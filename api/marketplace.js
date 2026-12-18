const { getAdmin, requireUser, json } = require("./_lib/admin");

const CATEGORIES = ["Jewellery", "Perfumes", "Fashion", "Accessories", "Kids Store"];
const DELIVERY = { Ruiru: 50, Juja: 100, Other: 100, Pickup: 0 };
const clean = (v, max = 180) => String(v || "").trim().slice(0, max);

function isAdmin(uid) {
  const allowed = (process.env.ROYAL_GLOW_ADMIN_UIDS || "").split(",").map(x => x.trim()).filter(Boolean);
  return allowed.includes(uid);
}
async function userRole(admin, uid) {
  const snap = await admin.firestore().collection("users").doc(uid).get();
  return snap.exists ? (snap.data().role || "customer") : "customer";
}
async function auth(req) {
  const result = await requireUser(req);
  return { ...result, role: await userRole(result.admin, result.decoded.uid) };
}
function fail(res, status, error) { return json(res, status, { error }); }

module.exports = async function handler(req, res) {
  const admin = getAdmin();
  const db = admin.firestore();
  const action = clean(req.query && req.query.action, 50);

  try {
    if (req.method === "GET" && action === "products") {
      const snap = await db.collection("products").where("status", "==", "active").limit(100).get();
      return json(res, 200, { products: snap.docs.map(d => ({ id: d.id, ...d.data() })) });
    }
    if (req.method === "GET" && action === "stores") {
      const snap = await db.collection("stores").where("status", "==", "active").limit(100).get();
      return json(res, 200, { stores: snap.docs.map(d => ({ id: d.id, ...d.data() })) });
    }

    const session = await auth(req);
    const uid = session.decoded.uid;
    const body = req.body || {};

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
      await ref.set({ uid, storeName, phone, description, status: "pending", submittedAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
      return json(res, 200, { message: "Seller application submitted for review." });
    }

    if (req.method === "POST" && action === "product-create") {
      if (!["seller", "admin"].includes(session.role) && !isAdmin(uid)) return fail(res, 403, "Your seller account is not approved yet.");
      const name = clean(body.name, 100), category = clean(body.category, 40);
      const description = clean(body.description, 1000), imageUrl = clean(body.imageUrl, 500);
      const price = Number(body.price), stock = Math.floor(Number(body.stock));
      if (name.length < 2 || !CATEGORIES.includes(category) || !Number.isFinite(price) || price < 1 || !Number.isInteger(stock) || stock < 0) {
        return fail(res, 400, "Check product name, category, price and stock.");
      }
      if (imageUrl && !/^https:\/\//i.test(imageUrl)) return fail(res, 400, "Product image must use a secure https URL.");
      const storeSnap = await db.collection("stores").doc(uid).get();
      if (!storeSnap.exists || storeSnap.data().status !== "active") return fail(res, 403, "Your store is not active.");
      const ref = await db.collection("products").add({
        sellerId: uid, storeName: storeSnap.data().name, name, category, description, imageUrl,
        price, stock, status: "pending", createdAt: admin.firestore.FieldValue.serverTimestamp()
      });
      return json(res, 201, { id: ref.id, message: "Product submitted for admin approval." });
    }

    if (req.method === "GET" && action === "my-orders") {
      const snap = await db.collection("orders").where("customerId", "==", uid).limit(50).get();
      return json(res, 200, { orders: snap.docs.map(d => ({ id: d.id, ...d.data() })) });
    }

    if (req.method === "GET" && action === "seller-products") {
      if (!["seller", "admin"].includes(session.role) && !isAdmin(uid)) return fail(res, 403, "Seller access is required.");
      const snap = await db.collection("products").where("sellerId", "==", uid).limit(100).get();
      return json(res, 200, { products: snap.docs.map(d => ({ id: d.id, ...d.data() })) });
    }

    if (req.method === "POST" && action === "order-create") {
      const lines = Array.isArray(body.items) ? body.items.slice(0, 30) : [];
      const area = clean(body.area, 20), phone = clean(body.phone, 25), location = clean(body.location, 180);
      if (!lines.length || !Object.prototype.hasOwnProperty.call(DELIVERY, area) || phone.length < 7) return fail(res, 400, "Provide cart items, phone number and delivery area.");
      const orderRef = db.collection("orders").doc();
      let subtotal = 0;
      const orderItems = [];
      await db.runTransaction(async tx => {
        for (const line of lines) {
          const id = clean(line.id, 100), qty = Math.floor(Number(line.qty));
          if (!id || !Number.isInteger(qty) || qty < 1 || qty > 20) throw new Error("Invalid cart item.");
          const productRef = db.collection("products").doc(id);
          const productSnap = await tx.get(productRef);
          if (!productSnap.exists || productSnap.data().status !== "active") throw new Error("A product is unavailable.");
          const p = productSnap.data();
          if (Number(p.stock) < qty) throw new Error("Not enough stock for " + p.name + ".");
          const lineTotal = Number(p.price) * qty;
          subtotal += lineTotal;
          orderItems.push({ productId: id, sellerId: p.sellerId, name: p.name, price: Number(p.price), qty, lineTotal });
          tx.update(productRef, { stock: Number(p.stock) - qty });
        }
        const deliveryFee = DELIVERY[area];
        tx.set(orderRef, {
          customerId: uid, customerName: clean(body.name, 100), phone, area, location,
          notes: clean(body.notes, 500), items: orderItems, subtotal, deliveryFee,
          total: subtotal + deliveryFee, status: "awaiting_payment", paymentStatus: "unpaid",
          createdAt: admin.firestore.FieldValue.serverTimestamp()
        });
      });
      return json(res, 201, { orderId: orderRef.id, subtotal, deliveryFee: DELIVERY[area], total: subtotal + DELIVERY[area], message: "Order created. Payment integration must be completed before collecting money." });
    }

    if (req.method === "POST" && action === "admin-approve-seller") {
      if (!isAdmin(uid)) return fail(res, 403, "Admin access is required.");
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
      if (!isAdmin(uid)) return fail(res, 403, "Admin access is required.");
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
