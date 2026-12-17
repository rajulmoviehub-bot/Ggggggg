const crypto = require("crypto");
const { requireUser, json } = require("./_lib/admin");

module.exports = async function handler(req, res) {
  if (req.method !== "POST") return json(res, 405, { error: "Method not allowed." });
  try {
    const { admin, decoded } = await requireUser(req);
    const code = String((req.body && req.body.code) || "").trim();
    if (!/^\d{6}$/.test(code)) return json(res, 400, { error: "Enter the six-digit code." });
    if (!process.env.OTP_HASH_SECRET) return json(res, 503, { error: "Email verification is not configured yet." });

    const db = admin.firestore();
    const ref = db.collection("emailVerificationCodes").doc(decoded.uid);
    const snap = await ref.get();
    if (!snap.exists) return json(res, 400, { error: "No active code. Request a new one." });
    const data = snap.data();
    if (Date.now() > data.expiresAt) {
      await ref.delete();
      return json(res, 400, { error: "That code has expired. Request a new one." });
    }
    if ((data.attempts || 0) >= 5) {
      await ref.delete();
      return json(res, 429, { error: "Too many incorrect attempts. Request a new code." });
    }

    const submitted = crypto.createHmac("sha256", process.env.OTP_HASH_SECRET).update(decoded.uid + ":" + code).digest();
    const expected = Buffer.from(data.hash, "hex");
    const valid = submitted.length === expected.length && crypto.timingSafeEqual(submitted, expected);
    if (!valid) {
      await ref.update({ attempts: (data.attempts || 0) + 1 });
      return json(res, 400, { error: "Incorrect code. Check the email and try again." });
    }

    await admin.auth().updateUser(decoded.uid, { emailVerified: true });
    await ref.delete();
    return json(res, 200, { message: "Email verified successfully. Your Royal Glow account is ready." });
  } catch (error) {
    console.error("verify-code:", error);
    return json(res, error.status || 500, { error: error.status ? error.message : "Could not verify the code." });
  }
};
