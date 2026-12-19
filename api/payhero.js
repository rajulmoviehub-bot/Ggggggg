const { getAdmin, requireUser, json } = require("./_lib/admin");

const clean = (v, max = 180) => String(v || "").trim().slice(0, max);
const fail = (res, status, error) => json(res, status, { error });
const configured = () => Boolean(
  process.env.PAYHERO_API_USERNAME &&
  process.env.PAYHERO_API_PASSWORD &&
  /^\d+$/.test(String(process.env.PAYHERO_CHANNEL_ID || "")) &&
  process.env.PAYHERO_CALLBACK_TOKEN
);
const authHeader = () => "Basic " + Buffer.from(
  process.env.PAYHERO_API_USERNAME + ":" + process.env.PAYHERO_API_PASSWORD
).toString("base64");

async function releaseStock(db, admin, orderRef, reason) {
  await db.runTransaction(async tx => {
    const snap = await tx.get(orderRef);
    if (!snap.exists) return;
    const order = snap.data();
    if (order.paymentStatus === "paid" || order.stockReleased === true) return;
    const refs = (order.items || []).map(item => db.collection("products").doc(item.productId));
    const productSnaps = [];
    for (const ref of refs) productSnaps.push(await tx.get(ref));
    for (let i = 0; i < refs.length; i++) {
      if (productSnaps[i].exists) {
        const qty = Number(order.items[i].qty || 0);
        tx.update(refs[i], { stock: admin.firestore.FieldValue.increment(qty) });
      }
    }
    tx.update(orderRef, {
      paymentStatus: "failed",
      status: "payment_failed",
      stockReleased: true,
      paymentFailureReason: clean(reason, 250),
      paymentUpdatedAt: admin.firestore.FieldValue.serverTimestamp()
    });
  });
}

module.exports = async function handler(req, res) {
  const action = clean(req.query && req.query.action, 30);
  try {
    const admin = getAdmin();
    const db = admin.firestore();

    if (action === "callback") {
      if (req.method !== "POST") return fail(res, 405, "Method not allowed.");
      const supplied = clean(req.query && req.query.token, 300);
      const expected = String(process.env.PAYHERO_CALLBACK_TOKEN || "");
      if (!expected || supplied.length !== expected.length ||
          !require("crypto").timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))) {
        return fail(res, 401, "Invalid callback token.");
      }
      const payload = req.body || {};
      const details = payload.response || {};
      const orderId = clean(details.User_Reference, 120);
      if (!orderId) return fail(res, 400, "Missing payment order reference.");
      const orderRef = db.collection("orders").doc(orderId);
      const orderSnap = await orderRef.get();
      if (!orderSnap.exists) return fail(res, 404, "Order not found.");
      const order = orderSnap.data();
      const amount = Number(details.Amount);
      const channelId = Number(details.channel_id);
      if (amount !== Number(order.total) || channelId !== Number(process.env.PAYHERO_CHANNEL_ID)) {
        return fail(res, 400, "Payment amount or channel does not match the order.");
      }
      if (payload.status === true) {
        await db.runTransaction(async tx => {
          const current = await tx.get(orderRef);
          if (!current.exists) throw new Error("Order not found.");
          if (current.data().paymentStatus === "paid") return;
          if (current.data().stockReleased === true || current.data().paymentStatus === "failed") {
            throw new Error("This order was already marked as failed and cannot be paid.");
          }
          tx.update(orderRef, {
            paymentStatus: "paid",
            status: "processing",
            paymentProvider: "PayHero M-Pesa",
            payheroReference: clean(details.Transaction_Reference, 100),
            mpesaReceipt: clean(details.MPESA_Reference, 40),
            paidAmount: amount,
            paidAt: admin.firestore.FieldValue.serverTimestamp(),
            paymentUpdatedAt: admin.firestore.FieldValue.serverTimestamp()
          });
        });
      } else {
        await releaseStock(db, admin, orderRef, "Customer did not complete the M-Pesa payment.");
      }
      return json(res, 200, { received: true });
    }

    const session = await requireUser(req);
    const uid = session.decoded.uid;
    const body = req.body || {};

    if (req.method === "GET" && action === "status") {
      const orderId = clean(req.query && req.query.orderId, 120);
      if (!orderId) return fail(res, 400, "Order ID is required.");
      const snap = await db.collection("orders").doc(orderId).get();
      if (!snap.exists || snap.data().customerId !== uid) return fail(res, 404, "Order not found.");
      const order = snap.data();
      return json(res, 200, {
        orderId,
        paymentStatus: order.paymentStatus || "unpaid",
        status: order.status,
        receipt: order.mpesaReceipt || null
      });
    }

    if (req.method === "POST" && action === "initiate") {
      if (!configured()) return fail(res, 503, "PayHero is not configured yet. Please contact the store.");
      const orderId = clean(body.orderId, 120);
      if (!orderId) return fail(res, 400, "Order ID is required.");
      const orderRef = db.collection("orders").doc(orderId);
      const orderSnap = await orderRef.get();
      if (!orderSnap.exists || orderSnap.data().customerId !== uid) return fail(res, 404, "Order not found.");
      const order = orderSnap.data();
      if (order.paymentStatus !== "unpaid") return fail(res, 409, "This order already has a payment request or payment status.");
      const host = String(req.headers["x-forwarded-host"] || req.headers.host || "").split(",")[0].trim();
      if (!host || !/^[a-z0-9.-]+$/i.test(host)) return fail(res, 500, "Could not determine the store callback address.");
      const callbackUrl = "https://" + host + "/api/payhero?action=callback&token=" + encodeURIComponent(process.env.PAYHERO_CALLBACK_TOKEN);
      let response;
      let result;
      try {
        response = await fetch("https://backend.payhero.co.ke/api/v2/payments", {
          method: "POST",
          headers: { "Authorization": authHeader(), "Content-Type": "application/json" },
          body: JSON.stringify({
            amount: Math.round(Number(order.total)),
            phone_number: clean(order.phone, 25),
            channel_id: Number(process.env.PAYHERO_CHANNEL_ID),
            provider: "m-pesa",
            external_reference: orderId,
            customer_name: clean(order.customerName, 100),
            callback_url: callbackUrl
          })
        });
        result = await response.json().catch(() => ({}));
      } catch (networkError) {
        await releaseStock(db, admin, orderRef, "Could not reach PayHero to start the payment.");
        return fail(res, 502, "Could not connect to PayHero. Please try again.");
      }
      if (!response.ok || result.success === false) {
        await releaseStock(db, admin, orderRef, result.error_message || result.message || "PayHero could not start the payment.");
        return fail(res, 502, result.error_message || result.message || "PayHero could not start the payment.");
      }
      await db.runTransaction(async tx => {
        const current = await tx.get(orderRef);
        if (!current.exists) throw new Error("Order not found.");
        if (current.data().paymentStatus === "unpaid") {
          tx.update(orderRef, {
            paymentStatus: "pending",
            paymentProvider: "PayHero M-Pesa",
            payheroReference: clean(result.reference, 100),
            checkoutRequestId: clean(result.CheckoutRequestID, 120),
            paymentUpdatedAt: admin.firestore.FieldValue.serverTimestamp()
          });
        }
      });
      return json(res, 200, {
        success: true,
        status: result.status || "QUEUED",
        orderId,
        message: "M-Pesa prompt requested. Complete the payment on your phone."
      });
    }

    return fail(res, 404, "Unknown PayHero action.");
  } catch (error) {
    console.error("payhero:", error);
    return fail(res, error.status || 500, error.message || "PayHero request failed.");
  }
};
