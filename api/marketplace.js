const { getAdmin, requireUser, json } = require("./_lib/admin");

const CATEGORIES = ["Jewellery", "Perfumes", "Fashion", "Accessories", "Kids Store"];
const DELIVERY = { Ruiru: 50, Juja: 100, Other: 100, Pickup: 0 };
const clean = (v, max = 180) => String(v || "").trim().slice(0, max);
const adminIds = () => (process.env.ROYAL_GLOW_ADMIN_UIDS || "").split(",").map(x => x.trim()).filter(Boolean);
const isAdmin = (uid, email) => adminIds().includes(uid) || (process.env.ROYAL_GLOW_ADMIN_EMAILS || "").split(",").map(x => x.trim().toLowerCase()).filter(Boolean).includes(String(email || "").toLowerCase());
const fail = (res, status, error) => json(res, status, { error });

async function sessionFor(req) {
  const session = await requireUser(req);
  const profile = await session.admin.firestore().collection("users").doc(session.decoded.uid).get();
  return { ...session, role: isAdmin(session.decoded.uid, session.decoded.email) ? "admin" : (profile.exists ? (profile.data().role || "customer") : "customer") };
}

module.exports = async function handler(req, res) {
  try {
    const admin = getAdmin();
    const db = admin.firestore();
    const action = clean(req.query && req.query.action, 50);
    const storefrontPrice = p => { const name = String(p.name || "").trim().toLowerCase(); if (name === "cat rings set (2 pcs)") return 400; if (name === "cat rings") return 200; return Number(p.price); };

    if (req.method === "GET" && action === "products") {
      const snap = await db.collection("products").where("status", "==", "active").limit(100).get();
      return json(res, 200, { products: snap.docs.map(d => { const p = d.data(); return { id: d.id, storeName: p.storeName, name: p.name, category: p.category, description: p.description, imageUrl: p.imageUrl, price: storefrontPrice(p), stock: p.stock }; }) });
    }
    if (req.method === "GET" && action === "stores") {
      const snap = await db.collection("stores").where("status", "==", "active").limit(100).get();
      return json(res, 200, { stores: snap.docs.map(d => { const s = d.data(); return { name: s.name, description: s.description, phone: s.phone, status: s.status }; }) });
    }

    const session = await sessionFor(req);
    const uid = session.decoded.uid;
    const adminUser = isAdmin(uid, session.decoded.email);
    const body = req.body || {};

    if (req.method === "GET" && action === "seller-status") {
      const [application, store] = await Promise.all([
        db.collection("sellerApplications").doc(uid).get(),
        db.collection("stores").doc(uid).get()
      ]);
      return json(res, 200, {
        role: session.role,
        application: application.exists ? { status: application.data().status, storeName: application.data().storeName } : null,
        store: store.exists ? { name: store.data().name, status: store.data().status } : null
      });
    }

    if (req.method === "GET" && action === "my-orders") {
      const snap = await db.collection("orders").where("customerId", "==", uid).limit(50).get();
      return json(res, 200, { orders: snap.docs.map(d => ({ id: d.id, ...d.data() })) });
    }

    if (req.method === "GET" && action === "seller-orders") {
      if (!["seller", "admin"].includes(session.role) && !adminUser) return fail(res, 403, "Seller access is required.");
      const snap = await db.collection("orders").where("sellerIds", "array-contains", uid).limit(50).get();
      return json(res, 200, { orders: snap.docs.map(d => ({ id: d.id, ...d.data() })) });
    }

    if (req.method === "GET" && action === "seller-products") {
      if (!["seller", "admin"].includes(session.role) && !adminUser) return fail(res, 403, "Seller access is required.");
      const snap = await db.collection("products").where("sellerId", "==", uid).limit(100).get();
      return json(res, 200, { products: snap.docs.map(d => ({ id: d.id, ...d.data() })) });
    }

    if (req.method === "GET" && action === "admin-dashboard") {
      if (!adminUser) return fail(res, 403, "Admin access is required.");
      const [applications, pendingProducts, orders] = await Promise.all([
        db.collection("sellerApplications").where("status", "==", "pending").limit(50).get(),
        db.collection("products").where("status", "==", "pending").limit(50).get(),
        db.collection("orders").limit(50).get()
      ]);
      return json(res, 200, {
        applications: applications.docs.map(d => ({ id: d.id, ...d.data() })),
        products: pendingProducts.docs.map(d => ({ id: d.id, ...d.data() })),
        orders: orders.docs.map(d => ({ id: d.id, ...d.data() }))
      });
    }

    if (req.method === "POST" && action === "seller-apply") {
      const user = await admin.auth().getUser(uid);
      if (!user.emailVerified) return fail(res, 403, "Verify your email before applying to sell.");
      const storeName = clean(body.storeName, 80);
      const phone = clean(body.phone, 25);
      const description = clean(body.description, 500);
      if (storeName.length < 2 || phone.length < 7) return fail(res, 400, "Enter a store name and valid phone number.");
      const ref = db.collection("sellerApplications").doc(uid);
      const old = await ref.get();
      if (old.exists && old.data().status === "pending") return fail(res, 409, "Your seller application is already under review.");
      await ref.set({ uid, storeName, phone, description, status: "pending", submittedAt: admin.firestore.FieldValue.serverTimestamp() });
      return json(res, 200, { message: "Seller application submitted for review." });
    }

    if (req.method === "POST" && action === "product-create") {
      if (!["seller", "admin"].includes(session.role) && !adminUser) return fail(res, 403, "Your seller account is not approved yet.");
      const name = clean(body.name, 100), category = clean(body.category, 40);
      const description = clean(body.description, 1000), imageUrl = clean(body.imageUrl, 500);
      const price = Number(body.price), stock = Math.floor(Number(body.stock));
      if (name.length < 2 || !CATEGORIES.includes(category) || !Number.isFinite(price) || price < 1 || !Number.isInteger(stock) || stock < 0) {
        return fail(res, 400, "Check product name, category, price and stock.");
      }
      if (imageUrl && !/^https:\/\//i.test(imageUrl)) return fail(res, 400, "Product image must use a secure https URL.");
      let storeSnap = await db.collection("stores").doc(uid).get();
      if (!storeSnap.exists && adminUser) {
        await db.collection("stores").doc(uid).set({ ownerId: uid, name: "Royal Glow Jewellery", phone: "0104125655", status: "active", createdAt: admin.firestore.FieldValue.serverTimestamp() });
        storeSnap = await db.collection("stores").doc(uid).get();
      }
      if (!storeSnap.exists || storeSnap.data().status !== "active") return fail(res, 403, "Your store is not active.");
      const ref = await db.collection("products").add({
        sellerId: uid, storeName: storeSnap.data().name, name, category, description, imageUrl,
        price, stock, status: "pending", createdAt: admin.firestore.FieldValue.serverTimestamp()
      });
      return json(res, 201, { id: ref.id, message: "Product submitted for admin approval." });
    }

    if (req.method === "POST" && action === "order-create") {
      if (!process.env.PAYHERO_API_USERNAME || !process.env.PAYHERO_API_PASSWORD ||
          !/^\\d+$/.test(String(process.env.PAYHERO_CHANNEL_ID || "")) ||
          !process.env.PAYHERO_CALLBACK_TOKEN) {
        return fail(res, 503, "M-Pesa checkout is temporarily unavailable while payment setup is completed.");
      }
      const rawLines = Array.isArray(body.items) ? body.items.slice(0, 30) : [];
      const area = clean(body.area, 20), phone = clean(body.phone, 25), location = clean(body.location, 180);
      if (!rawLines.length || !Object.prototype.hasOwnProperty.call(DELIVERY, area) || phone.length < 7) {
        return fail(res, 400, "Provide cart items, phone number and delivery area.");
      }
      const quantities = new Map();
      for (const line of rawLines) {
        const id = clean(line.id, 100), qty = Math.floor(Number(line.qty));
        if (!id || !Number.isInteger(qty) || qty < 1 || qty > 20) return fail(res, 400, "Invalid cart item.");
        quantities.set(id, (quantities.get(id) || 0) + qty);
      }
      const orderRef = db.collection("orders").doc();
      let subtotal = 0;
      const orderItems = [];
      const sellerIds = new Set();
      await db.runTransaction(async tx => {
        subtotal = 0;
        orderItems.length = 0;
        sellerIds.clear();
        const refs = [...quantities.keys()].map(id => db.collection("products").doc(id));
        const snaps = [];
        for (const ref of refs) snaps.push(await tx.get(ref));
        const updates = [];
        for (let i = 0; i < refs.length; i++) {
          const snap = snaps[i], id = refs[i].id, qty = quantities.get(id);
          if (!snap.exists || snap.data().status !== "active") throw new Error("A product is unavailable.");
          const p = snap.data();
          if (Number(p.stock) < qty) throw new Error("Not enough stock for " + p.name + ".");
          const unitPrice = storefrontPrice(p);
          const lineTotal = unitPrice * qty;
          subtotal += lineTotal;
          orderItems.push({ productId: id, sellerId: p.sellerId, storeName: p.storeName, name: p.name, price: unitPrice, qty, lineTotal });
          if (p.sellerId) sellerIds.add(p.sellerId);
          updates.push({ ref: refs[i], stock: Number(p.stock) - qty });
        }
        for (const update of updates) tx.update(update.ref, { stock: update.stock });
        const deliveryFee = DELIVERY[area];
        tx.set(orderRef, {
          customerId: uid, customerName: clean(body.name, 100), phone, area, location,
          notes: clean(body.notes, 500), items: orderItems, sellerIds: [...sellerIds], subtotal, deliveryFee,
          total: subtotal + deliveryFee, status: "awaiting_payment", paymentStatus: "unpaid",
          createdAt: admin.firestore.FieldValue.serverTimestamp()
        });
      });
      return json(res, 201, { orderId: orderRef.id, subtotal, deliveryFee: DELIVERY[area], total: subtotal + DELIVERY[area], message: "Order created. Payment integration must be completed before collecting money." });
    }

    if (req.method === "POST" && action === "admin-approve-seller") {
      if (!adminUser) return fail(res, 403, "Admin access is required.");
      const sellerId = clean(body.sellerId, 128);
      if (!sellerId) return fail(res, 400, "Seller ID is required.");
      const appRef = db.collection("sellerApplications").doc(sellerId);
      const appSnap = await appRef.get();
      if (!appSnap.exists) return fail(res, 404, "Seller application not found.");
      const a = appSnap.data();
      const batch = db.batch();
      batch.set(db.collection("stores").doc(sellerId), { ownerId: sellerId, name: a.storeName, phone: a.phone, description: a.description, status: "active", createdAt: admin.firestore.FieldValue.serverTimestamp() });
      batch.set(db.collection("users").doc(sellerId), { role: "seller" }, { merge: true });
      batch.update(appRef, { status: "approved", reviewedAt: admin.firestore.FieldValue.serverTimestamp() });
      await batch.commit();
      return json(res, 200, { message: "Seller approved and store activated." });
    }

    if (req.method === "POST" && action === "admin-approve-product") {
      if (!adminUser) return fail(res, 403, "Admin access is required.");
      const productId = clean(body.productId, 128);
      if (!productId) return fail(res, 400, "Product ID is required.");
      await db.collection("products").doc(productId).update({ status: "active", approvedAt: admin.firestore.FieldValue.serverTimestamp() });
      return json(res, 200, { message: "Product approved and published." });
    }

    return fail(res, 404, "Unknown marketplace action.");
  } catch (error) {
    console.error("marketplace:", error);
    const status = error.status || (error.message && (error.message.includes("unavailable") || error.message.includes("stock") || error.message.includes("Invalid")) ? 400 : 500);
    return fail(res, status, error.message || "Marketplace request failed.");
  }
};
