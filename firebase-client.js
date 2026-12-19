import { initializeApp } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js";
import { getAuth, createUserWithEmailAndPassword, signInWithEmailAndPassword, signOut, updateProfile, onAuthStateChanged, sendEmailVerification, sendPasswordResetEmail, reload } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js";
import { getFirestore, doc, setDoc, getDoc, serverTimestamp } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyAwl-ag5B_Acr8B-G7Zp2tZdBcSb8IpqN0",
  authDomain: "royal-glow-jewellery-7ace5.firebaseapp.com",
  projectId: "royal-glow-jewellery-7ace5",
  appId: "1:420212906613:web:db0202af92948a53c0763c"
};
const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

window.rgApi = async (action, method = "GET", body = null) => {
  const user = auth.currentUser;
  if (!user) throw new Error("Please sign in first.");
  const token = await user.getIdToken();
  const response = await fetch("/api/marketplace?action=" + encodeURIComponent(action), {
    method,
    headers: { "Content-Type": "application/json", "Authorization": "Bearer " + token },
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Marketplace request failed.");
  return data;
};

window.rgPayhero = async (action, method = "GET", body = null, orderId = null) => {
  const user = auth.currentUser;
  if (!user) throw new Error("Please sign in first.");
  const token = await user.getIdToken();
  const query = new URLSearchParams({ action });
  if (orderId) query.set("orderId", orderId);
  const response = await fetch("/api/payhero?" + query.toString(), {
    method,
    headers: { "Content-Type": "application/json", "Authorization": "Bearer " + token },
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "PayHero request failed.");
  return data;
};

window.rgSetUser = user => {
  window.currentRoyalGlowUser = user;
  if (typeof window.setRoyalGlowCurrentUser === "function") window.setRoyalGlowCurrentUser(user);
};

window.register = async () => {
  const name = document.getElementById("regName")?.value.trim();
  const phone = document.getElementById("regPhone")?.value.trim();
  const email = document.getElementById("regEmail")?.value.trim().toLowerCase();
  const password = document.getElementById("regPass")?.value || "";
  const agree = document.getElementById("agree")?.checked;
  if (!name || !phone || !email || password.length < 6) return alert("Fill all fields. Password must have at least 6 characters.");
  if (!agree) return alert("Please accept Terms & Privacy.");
  try {
    const credential = await createUserWithEmailAndPassword(auth, email, password);
    await updateProfile(credential.user, { displayName: name });
    await setDoc(doc(db, "users", credential.user.uid), {
      name, phone, email, role: "customer", createdAt: serverTimestamp()
    }, { merge: true });
    await sendEmailVerification(credential.user);
    alert("Account created. A verification link has been sent to your email. Verify it before applying to sell.");
  } catch (error) {
    alert(error.message || "Could not create your account.");
  }
};

window.login = async () => {
  const email = document.getElementById("loginEmail")?.value.trim().toLowerCase();
  const password = document.getElementById("loginPass")?.value || "";
  if (!email || !password) return alert("Enter your email and password.");
  try {
    await signInWithEmailAndPassword(auth, email, password);
  } catch (error) {
    alert(error.message || "Could not sign in.");
  }
};

window.resetPassword = async () => {
  const email = document.getElementById("loginEmail")?.value.trim().toLowerCase();
  if (!email) return alert("Enter your email address first, then tap Forgot password.");
  try {
    await sendPasswordResetEmail(auth, email);
    alert("Password reset link sent. Check your email inbox and spam folder.");
  } catch (error) {
    alert(error.message || "Could not send password reset email.");
  }
};

window.logout = async () => {
  try { await signOut(auth); } catch (error) { alert(error.message); }
};

window.sendVerification = async () => {
  if (!auth.currentUser) return alert("Please sign in first.");
  try {
    await sendEmailVerification(auth.currentUser);
    alert("Verification email sent. Check your inbox and spam folder.");
  } catch (error) { alert(error.message || "Could not send verification email."); }
};

window.refreshVerification = async () => {
  if (!auth.currentUser) return;
  try {
    await reload(auth.currentUser);
    const user = auth.currentUser;
    const profile = await getDoc(doc(db, "users", user.uid));
    window.rgSetUser({
      uid: user.uid, name: user.displayName || profile.data()?.name || "Customer",
      phone: profile.data()?.phone || "", email: user.email,
      emailVerified: user.emailVerified
    });
    if (user.emailVerified) alert("Email verified. You can now apply to become a seller.");
    else alert("Email is not verified yet. Open the verification link sent to your email.");
  } catch (error) { alert(error.message || "Could not refresh verification status."); }
};

onAuthStateChanged(auth, async user => {
  if (!user) return window.rgSetUser(null);
  try {
    const profile = await getDoc(doc(db, "users", user.uid));
    const data = profile.exists() ? profile.data() : {};
    let role = "customer";
    try {
      const status = await window.rgApi("seller-status");
      role = status.role || "customer";
    } catch (_) {}
    window.rgSetUser({
      uid: user.uid,
      name: role === "admin" ? "Royal Glow Admin" : (user.displayName || data.name || "Customer"),
      phone: role === "admin" ? "" : (data.phone || ""),
      email: user.email,
      emailVerified: user.emailVerified,
      role
    });
  } catch {
    window.rgSetUser({ uid: user.uid, name: user.displayName || "Customer", phone: "", email: user.email, emailVerified: user.emailVerified, role: "customer" });
  }
});

try {
  const response = await fetch("/api/marketplace?action=products");
  if (response.ok) {
    const data = await response.json();
    if (Array.isArray(data.products) && typeof window.loadRoyalGlowProducts === "function") window.loadRoyalGlowProducts(data.products);
  }
} catch (error) {
  console.warn("Marketplace products are not available yet.", error);
}
