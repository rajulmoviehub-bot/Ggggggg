
function rgEsc(v){return String(v==null?"":v).replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;").replaceAll("'","&#39;")}
function rgMoney(v){return "KSh "+Number(v||0).toLocaleString("en-KE")}
async function openSellerPortal(){
 const u=window.currentRoyalGlowUser;
 if(!u){openModal("account");return}
 if(!u.emailVerified){openContent("<h2>🏪 Sell on Royal Glow</h2><div class=\"notice\">Verify your email before applying to become a seller.</div><button class=\"wide\" onclick=\"sendVerification()\">Send verification email</button><button class=\"wide soft\" onclick=\"refreshVerification()\">I have verified — refresh status</button>");return}
 try{const s=await window.rgApi("seller-status");if(s.role==="admin"){await rgAdminDashboard();return}if(s.role==="seller"){await rgSellerDashboard();return}if(s.application&&s.application.status==="pending"){openContent("<h2>🏪 Seller Application</h2><div class=\"notice\">Your application for <b>"+rgEsc(s.application.storeName)+"</b> is pending admin review.</div>");return}
 openContent("<h2>🏪 Open your store on Royal Glow</h2><p>Apply to sell your products to Royal Glow customers. New stores and products are reviewed before publication.</p><label>Store name</label><input class=\"field\" id=\"rgStoreName\" placeholder=\"Your shop name\"><label>Business phone</label><input class=\"field\" id=\"rgSellerPhone\" value=\""+rgEsc(u.phone||"")+"\" placeholder=\"07XXXXXXXX\"><label>About your store</label><textarea class=\"field\" id=\"rgStoreDescription\" placeholder=\"What products do you sell?\"></textarea><button class=\"wide\" onclick=\"rgSubmitSellerApplication()\">Submit seller application</button>");
 }catch(e){openContent("<h2>Seller portal</h2><div class=\"notice\">"+rgEsc(e.message)+"</div>")}
}
async function rgSubmitSellerApplication(){try{const r=await window.rgApi("seller-apply","POST",{storeName:document.getElementById("rgStoreName").value,phone:document.getElementById("rgSellerPhone").value,description:document.getElementById("rgStoreDescription").value});alert(r.message);openSellerPortal()}catch(e){alert(e.message)}}
async function rgSellerDashboard(){try{const d=await window.rgApi("seller-products");let html="<h2>🏪 Seller Dashboard</h2><p>Add products to your store. Listings appear after admin approval.</p><label>Product name</label><input class=\"field\" id=\"rgProductName\" placeholder=\"Product name\"><label>Category</label><select class=\"field\" id=\"rgProductCategory\"><option>Jewellery</option><option>Perfumes</option><option>Fashion</option><option>Accessories</option><option>Kids Store</option></select><label>Price (KSh)</label><input class=\"field\" id=\"rgProductPrice\" type=\"number\" min=\"1\"><label>Stock quantity</label><input class=\"field\" id=\"rgProductStock\" type=\"number\" min=\"0\"><label>Product image URL (https)</label><input class=\"field\" id=\"rgProductImage\" placeholder=\"https://...\"><label>Description</label><textarea class=\"field\" id=\"rgProductDescription\"></textarea><button class=\"wide\" onclick=\"rgSubmitProduct()\">Submit product for approval</button><h3>Your products</h3>";if(d.products.length){d.products.forEach(function(p){html+="<div class=\"adminbox\"><b>"+rgEsc(p.name)+"</b><p>"+rgMoney(p.price)+" • Stock: "+p.stock+"</p><span class=\"tag\">"+rgEsc(p.status)+"</span></div>"})}else{html+="<div class=\"empty\">No products submitted yet.</div>"}openContent(html)}catch(e){openContent("<h2>Seller Dashboard</h2><div class=\"notice\">"+rgEsc(e.message)+"</div>")}}
async function rgSubmitProduct(){try{const body={name:document.getElementById("rgProductName").value,category:document.getElementById("rgProductCategory").value,price:document.getElementById("rgProductPrice").value,stock:document.getElementById("rgProductStock").value,imageUrl:document.getElementById("rgProductImage").value,description:document.getElementById("rgProductDescription").value};const r=await window.rgApi("product-create","POST",body);alert(r.message);rgSellerDashboard()}catch(e){alert(e.message)}}
async function rgAdminDashboard(){try{const d=await window.rgApi("admin-dashboard");let html="<h2>⚙️ Royal Glow Marketplace Admin</h2><p>Review new seller applications and product listings.</p><h3>Pending sellers ("+d.applications.length+")</h3>";if(d.applications.length){d.applications.forEach(function(a){html+="<div class=\"adminbox\"><b>"+rgEsc(a.storeName)+"</b><p>"+rgEsc(a.phone)+"</p><p>"+rgEsc(a.description)+"</p><button class=\"wide\" onclick=\"rgApproveSeller('"+rgEsc(a.uid)+"')\">Approve seller</button></div>"})}else{html+="<p>No pending applications.</p>"}html+="<h3>Pending products ("+d.products.length+")</h3>";if(d.products.length){d.products.forEach(function(p){html+="<div class=\"adminbox\"><b>"+rgEsc(p.name)+"</b><p>"+rgMoney(p.price)+" • Stock: "+p.stock+" • "+rgEsc(p.storeName)+"</p><button class=\"wide\" onclick=\"rgApproveProduct('"+rgEsc(p.id)+"')\">Approve product</button></div>"})}else{html+="<p>No pending products.</p>"}html+="<button class=\"wide dark\" onclick=\"rgAdminDashboard()\">Refresh dashboard</button>";openContent(html)}catch(e){openContent("<h2>Admin Dashboard</h2><div class=\"notice\">"+rgEsc(e.message)+"<br>Admin access requires your Firebase UID in Vercel environment variable ROYAL_GLOW_ADMIN_UIDS.</div>")}}
async function rgApproveSeller(uid){try{const r=await window.rgApi("admin-approve-seller","POST",{sellerId:uid});alert(r.message);rgAdminDashboard()}catch(e){alert(e.message)}}
async function rgApproveProduct(id){try{const r=await window.rgApi("admin-approve-product","POST",{productId:id});alert(r.message);rgAdminDashboard()}catch(e){alert(e.message)}}
window.openSellerPortal=openSellerPortal;
window.rgSubmitSellerApplication=rgSubmitSellerApplication;window.rgSubmitProduct=rgSubmitProduct;window.rgApproveSeller=rgApproveSeller;window.rgApproveProduct=rgApproveProduct;window.rgAdminDashboard=rgAdminDashboard;

window.loadRoyalGlowProducts=function(items){
 const list=(items||[]).map(function(p){const image=String(p.imageUrl||"");return {id:String(p.id),name:rgEsc(p.name).slice(0,300),category:rgEsc(p.category).slice(0,80),price:Number(p.price),qty:Number(p.stock),stock:Number(p.stock),old:null,image:rgEsc(/^https:\/\//i.test(image)?image:"https://images.unsplash.com/photo-1523275335684-37898b6baf30?w=500"),deal:false,storeName:rgEsc(p.storeName)}});
 list.forEach(function(p){const i=products.findIndex(function(x){return x.id===p.id});if(i>=0)products[i]=p;else products.push(p)});
 renderProducts();
};

window.showOrders=async function(){
 if(!window.currentRoyalGlowUser){openModal("account");return}
 try{
  const data=await window.rgApi("my-orders");
  let html="<h2>📦 My Orders</h2>";
  if(!data.orders.length){html+="<div class=\"empty\">No marketplace orders yet.</div>"}
  data.orders.slice().reverse().forEach(function(o){
   const date=o.createdAt&&o.createdAt._seconds?new Date(o.createdAt._seconds*1000).toLocaleString():"Recently placed";
   html+="<div class=\"adminbox\"><b>"+rgEsc(o.id)+"</b><p>"+date+"</p><p>"+o.items.map(function(i){return rgEsc(i.name)+" × "+i.qty}).join("<br>")+"</p><p>Total: <b>"+rgMoney(o.total)+"</b></p><span class=\"tag\">"+rgEsc(o.status)+"</span> <span class=\"tag\">"+rgEsc(o.paymentStatus)+"</span></div>";
  });
  const local=JSON.parse(localStorage.getItem("rg_orders")||"[]").filter(function(o){return o.phone===window.currentRoyalGlowUser.phone});
  if(local.length){html+="<h3>Earlier WhatsApp enquiries</h3>";local.slice().reverse().forEach(function(o){html+="<div class=\"adminbox\"><b>"+rgEsc(o.id)+"</b><p>"+rgEsc(o.date)+"</p><p>"+rgEsc(o.items).replaceAll("\\n","<br>")+"</p><p>Total: "+rgMoney(o.total)+"</p><span class=\"tag\">"+rgEsc(o.status)+"</span></div>"})}
  openContent(html);
 }catch(e){openContent("<h2>📦 My Orders</h2><div class=\"notice\">"+rgEsc(e.message)+"</div>")}
};
