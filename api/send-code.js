const crypto = require("crypto");
const { requireUser, json } = require("./_lib/admin");

module.exports = async function handler(req, res) {
  if (req.method !== "POST") return json(res, 405, { error: "Method not allowed." });
  try {
    const { admin, decoded } = await requireUser(req);
    const user = await admin.auth().getUser(decoded.uid);
    if (!user.email) return json(res, 400, { error: "Your account has no email address." });
    if (user.emailVerified) return json(res, 200, { message: "Your email is already verified." });
    if (!process.env.RESEND_API_KEY || !process.env.OTP_HASH_SECRET) {
      return json(res, 503, { error: "Email verification is not configured yet. Please contact the site owner." });
    }

    const db = admin.firestore();
    const ref = db.collection("emailVerificationCodes").doc(decoded.uid);
    const old = await ref.get();
    if (old.exists && Date.now() - (old.data().sentAt || 0) < 60_000) {
      return json(res, 429, { error: "Please wait one minute before requesting another code." });
    }

    const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
    const hash = crypto.createHmac("sha256", process.env.OTP_HASH_SECRET).update(decoded.uid + ":" + code).digest("hex");
    const expiresAt = Date.now() + 10 * 60 * 1000;
    await ref.set({ hash, expiresAt, sentAt: Date.now(), attempts: 0 });

    const from = process.env.RESEND_FROM || "Royal Glow <onboarding@resend.dev>";
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: "Bearer " + process.env.RESEND_API_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({
        from,
        to: [user.email],
        subject: "Your Royal Glow verification code",
        text: "Hello " + (user.displayName || "Customer") + ",\n\nYour Royal Glow verification code is " + code + ". It expires in 10 minutes. Do not share this code with anyone.\n\nIf you did not request this code, you can ignore this email."
      })
    });
    if (!response.ok) {
      await ref.delete();
      const detail = await response.text();
      console.error("Resend delivery failed:", response.status, detail);
      return json(res, 502, { error: "We could not send the email. Check the email service setup and try again." });
    }
    return json(res, 200, { message: "A six-digit code has been sent to your email. It expires in 10 minutes." });
  } catch (error) {
    console.error("send-code:", error);
    return json(res, error.status || 500, { error: error.status ? error.message : "Could not send a verification code." });
  }
};
