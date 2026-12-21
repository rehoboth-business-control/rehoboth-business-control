
import {
  loadData,
  saveData,
  exportData,
  importData,
  SUPPORTED_CURRENCIES
} from "./db.js";

const SUPABASE_URL = "https://jwhpzqggmyojenffxsgj.supabase.co";
const SUPABASE_KEY = "sb_publishable_iVWPQiYi187MqC931drdGA_744CkoOW";

let supabase = null;
let authSession = null;

let state = loadData();
let activePage = "dashboard";
let remoteContext = null;
let remoteStatus = "Connexion distante en attente.";

const app = document.getElementById("app");

const CURRENCIES = {
  USD: "Dollar américain",
  CDF: "Franc congolais",
  UGX: "Shilling ougandais",
  KES: "Shilling kényan",
  RWF: "Franc rwandais"
};

try {
  const { createClient } = await import(
    "https://esm.sh/@supabase/supabase-js@2"
  );

  supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;

  authSession = data.session;

  supabase.auth.onAuthStateChange((_event, session) => {
    authSession = session;

    if (session) {
      loadRemoteContext();
    } else {
      remoteContext = null;
      remoteStatus = "Déconnecté de Supabase.";
      render();
    }
  });
} catch (error) {
  console.warn("Connexion distante indisponible.", error);
}

function id() {
  return crypto.randomUUID
    ? crypto.randomUUID()
    : Date.now().toString(36) + Math.random().toString(36).slice(2);
}

function safe(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[char]);
}

function currencyName(currency) {
  return CURRENCIES[currency] || currency;
}

function currentCurrency() {
  return state.settings.currency || "USD";
}

function getRate(currency) {
  if (currency === "CDF") return 1;

  return Number(state.settings.exchangeRates?.[currency]) || 0;
}

function money(value, currency = currentCurrency()) {
  try {
    return new Intl.NumberFormat("fr-FR", {
      style: "currency",
      currency
    }).format(Number(value) || 0);
  } catch {
    return (Number(value) || 0).toFixed(2) + " " + currency;
  }
}

function toCDF(amount, currency, savedRate = null) {
  const rate = currency === "CDF"
    ? 1
    : Number(savedRate) > 0
      ? Number(savedRate)
      : getRate(currency);

  return {
    value: Number(amount || 0) * rate,
    rate,
    estimated: !(Number(savedRate) > 0)
  };
}

function persist() {
  saveData(state);
}

function notify(message) {
  let box = document.getElementById("notification");

  if (!box) {
    box = document.createElement("div");
    box.id = "notification";
    box.style.cssText =
      "position:fixed;bottom:20px;left:5%;width:90%;" +
      "background:#101b35;color:white;padding:15px;" +
      "border-radius:10px;text-align:center;z-index:9999";
    document.body.appendChild(box);
  }

  box.textContent = message;
  box.hidden = false;

  setTimeout(() => {
    box.hidden = true;
  }, 3000);
}

async function loadRemoteContext() {
  if (!supabase || !authSession?.user?.id) {
    remoteContext = null;
    remoteStatus = "Mode local : connexion distante indisponible.";
    return;
  }

  remoteStatus = "Vérification de REHOBOTH GROUP...";
  render();

  try {
    const { data: memberships, error: memberError } = await supabase
      .from("organization_members")
      .select("organization_id, role, organizations(name)")
      .eq("user_id", authSession.user.id);

    if (memberError) throw memberError;

    const membership = (memberships || []).find(
      item => item.organizations?.name === "REHOBOTH GROUP"
    );

    if (!membership) {
      throw new Error("Aucune appartenance à REHOBOTH GROUP.");
    }

    const { data: sites, error: siteError } = await supabase
      .from("sites")
      .select("id, name, active")
      .eq("organization_id", membership.organization_id)
      .eq("active", true);

    if (siteError) throw siteError;

    const selectedSite = (sites || []).find(
      site => site.name === state.siteName
    ) || (sites || [])[0];

    if (!selectedSite) {
      throw new Error("Aucun site actif trouvé.");
    }

    // ARTICLES : récupération de la devise de chaque article.
    const { data: products, error: productsError } = await supabase
      .from("products")
      .select("id, name, purchase_price, selling_price, currency, site_stock(quantity, site_id)")
      .eq("organization_id", membership.organization_id)
      .eq("active", true);

    if (productsError) throw productsError;

    // VENTES : récupération de la devise et du taux historique.
    const { data: sales, error: salesError } = await supabase
      .from("sales")
      .select("id, reference, total_amount, status, created_at, currency, exchange_rate_cdf_per_unit, sale_items(product_id, quantity, unit_price, purchase_price, subtotal)")
      .eq("site_id", selectedSite.id)
      .order("created_at", { ascending: false })
      .limit(100);

    if (salesError) throw salesError;

    remoteContext = {
      organizationId: membership.organization_id,
      role: membership.role,
      siteId: selectedSite.id,
      siteName: selectedSite.name,
      sites: sites || [],
      products: products || [],
      sales: sales || []
    };

    remoteStatus = "Connecté à Supabase — " + selectedSite.name;
  } catch (error) {
    remoteContext = null;
    remoteStatus = "Synchronisation non activée : " + error.message;
    console.error(error);
  }

  render();
}

function currencyOptions(selected) {
  return SUPPORTED_CURRENCIES.map(currency => `
    <option value="${currency}"
      ${selected === currency ? "selected" : ""}>
      ${currency} — ${currencyName(currency)}
    </option>
  `).join("");
}

function header() {
  return `
    <header>
      <h1>REHOBOTH GROUP</h1>
      <p>BUSINESS CONTROL</p>
      <small>${safe(state.siteName)}</small>
      <p style="font-size:12px;color:#d5a642">
        ${safe(remoteStatus)}
      </p>
      ${supabase && authSession
        ? '<button id="logout-btn" type="button">Déconnexion</button>'
        : ""}
    </header>

    <nav style="display:flex;gap:6px;flex-wrap:wrap;padding:12px;background:#1c2b4b">
      ${[
        ["dashboard", "Accueil"],
        ["products", "Articles"],
        ["sales", "Ventes"],
        ["reports", "Rapports"],
        ["settings", "Paramètres"]
      ].map(([page, label]) => `
        <button data-page="${page}"
          style="background:${activePage === page ? "#d5a642" : "#101b35"};
          color:${activePage === page ? "#101b35" : "white"}">
          ${label}
        </button>
      `).join("")}
    </nav>
  `;
}

function dashboard() {
  const stock = state.products.reduce(
    (sum, p) => sum + Number(p.stock || 0), 0
  );

  const lowStock = state.products.filter(
    p => Number(p.stock) <= Number(p.minStock)
  );

  const revenueByCurrency = {};

  state.sales.forEach(sale => {
    const currency = sale.currency || "USD";
    revenueByCurrency[currency] =
      (revenueByCurrency[currency] || 0) + Number(sale.total || 0);
  });

  return `
    <section>
      <h2>Tableau de bord</h2>
      <p>Bienvenue dans votre espace de gestion commerciale.</p>
      <p><b>Site :</b> ${safe(state.siteName)}</p>
      <p><b>Devise de référence :</b> CDF</p>
      <p><b>État du serveur :</b> ${safe(remoteStatus)}</p>

      ${remoteContext ? `
        <p><b>Organisation :</b> REHOBOTH GROUP</p>
        <p><b>Votre rôle :</b> ${safe(remoteContext.role)}</p>
        <p><b>Articles Supabase :</b> ${remoteContext.products.length}</p>
        <p><b>Ventes Supabase :</b> ${remoteContext.sales.length}</p>
      ` : ""}
    </section>

    <section>
      <h2>Situation commerciale</h2>
      <p>Articles enregistrés : <b>${state.products.length}</b></p>
      <p>Unités en stock : <b>${stock}</b></p>
      <p>Nombre de ventes : <b>${state.sales.length}</b></p>
    </section>

    <section>
      <h2>Chiffre d'affaires par devise</h2>
      ${Object.entries(revenueByCurrency).map(([currency, amount]) => `
        <p>${currency} : <b>${money(amount, currency)}</b></p>
      `).join("") || "<p>Aucune vente enregistrée.</p>"}
    </section>

    <section>
      <h2>Alertes de stock</h2>
      ${lowStock.length
        ? lowStock.map(p => `
          <p style="color:#c0392b">
            ⚠ ${safe(p.name)} : ${p.stock} restant(s)
          </p>
        `).join("")
        : "<p>Aucune alerte de stock.</p>"
      }
    </section>

    <section>
      <h2>Dernières ventes</h2>
      ${state.sales.slice(-5).reverse().map(s => `
        <p>
          ${safe(s.productName)} —
          ${s.quantity} unité(s) —
          ${money(s.total, s.currency || "USD")}
        </p>
      `).join("") || "<p>Aucune vente enregistrée.</p>"}
    </section>
  `;
}

function productsPage() {
  return `
    <section>
      <h2>Enregistrer un article</h2>

      <form id="product-form">
        <label>Nom de l'article</label>
        <input name="name" required placeholder="Nom du produit">

        <label>Prix d'achat unitaire</label>
        <input name="purchasePrice" type="number" min="0"
          step="0.01" required>

        <label>Prix de vente unitaire</label>
        <input name="salePrice" type="number" min="0"
          step="0.01" required>

        <label>Devise de l'article</label>
        <select name="currency" required>
          ${currencyOptions(currentCurrency())}
        </select>

        <label>Quantité initiale</label>
        <input name="stock" type="number" min="0"
          step="1" required>

        <label>Seuil d'alerte</label>
        <input name="minStock" type="number" min="0"
          value="5" required>

        <button type="submit">Enregistrer l'article</button>
      </form>
    </section>

    <section>
      <h2>Inventaire des articles</h2>

      ${state.products.map(p => {
        const currency = p.currency || "USD";
        return `
          <div style="border-bottom:1px solid #ddd;padding:12px 0">
            <b>${safe(p.name)}</b>
            <p>Stock : ${p.stock}</p>
            <p>Devise : ${currency}</p>
            <p>Prix d'achat : ${money(p.purchasePrice, currency)}</p>
            <p>Prix de vente : ${money(p.salePrice, currency)}</p>
            <p>Marge unitaire :
              ${money(p.salePrice - p.purchasePrice, currency)}
            </p>
            <button data-delete-product="${safe(p.id)}"
              style="background:#c0392b">
              Supprimer
            </button>
          </div>
        `;
      }).join("") || "<p>Aucun article enregistré.</p>"}
    </section>
  `;
}

function salesPage() {
  return `
    <section>
      <h2>Enregistrer une vente</h2>

      <form id="sale-form">
        <label>Choisir un article</label>
        <select name="productId" required>
          <option value="">Sélectionner un article</option>
          ${state.products.map(p => `
            <option value="${safe(p.id)}" ${p.stock <= 0 ? "disabled" : ""}>
              ${safe(p.name)} — ${p.stock} en stock —
              ${money(p.salePrice, p.currency || "USD")}
            </option>
          `).join("")}
        </select>

        <label>Quantité vendue</label>
        <input name="quantity" type="number" min="1"
          step="1" required>

        <button type="submit">Confirmer la vente</button>
      </form>
    </section>

    <section>
      <h2>Historique des ventes</h2>
      ${state.sales.slice().reverse().map(s => {
        const currency = s.currency || "USD";
        return `
          <div style="border-bottom:1px solid #ddd;padding:12px 0">
            <b>${safe(s.productName)}</b>
            <p>Quantité : ${s.quantity}</p>
            <p>Total : ${money(s.total, currency)}</p>
            <p>Devise : ${currency}</p>
            <small>${safe(s.date)}</small>
          </div>
        `;
      }).join("") || "<p>Aucune vente enregistrée.</p>"}
    </section>
  `;
}

function reportsPage() {
  const totals = {};
  let consolidatedCDF = 0;
  let estimatedConversions = 0;
  let totalProfitCDF = 0;

  state.sales.forEach(sale => {
    const currency = sale.currency || "USD";
    const amount = Number(sale.total || 0);

    totals[currency] = (totals[currency] || 0) + amount;

    const conversion = toCDF(
      amount,
      currency,
      sale.exchangeRateCdfPerUnit
    );

    consolidatedCDF += conversion.value;

    if (conversion.estimated && currency !== "CDF") {
      estimatedConversions++;
    }

    const profit =
      (Number(sale.unitPrice || 0) -
       Number(sale.purchasePrice || 0)) *
      Number(sale.quantity || 0);

    totalProfitCDF += toCDF(
      profit,
      currency,
      sale.exchangeRateCdfPerUnit
    ).value;
  });

  return `
    <section>
      <h2>Rapport commercial par devise</h2>

      ${Object.entries(totals).map(([currency, amount]) => `
        <p>${currency} : <b>${money(amount, currency)}</b></p>
      `).join("") || "<p>Aucune transaction.</p>"}
    </section>

    <section>
      <h2>Rapport consolidé en CDF</h2>
      <p>Chiffre d'affaires converti :</p>
      <h2>${money(consolidatedCDF, "CDF")}</h2>
      <p>Marge brute estimée :</p>
      <h3>${money(totalProfitCDF, "CDF")}</h3>
      <p>Nombre de transactions : ${state.sales.length}</p>
      <p>Conversions utilisant un taux actuel faute de taux historique :
        ${estimatedConversions}
      </p>
      <small>
        Les conversions des anciennes opérations sans taux enregistré
        sont indicatives et non des valeurs historiques certifiées.
      </small>
    </section>

    <section>
      <h2>État du stock</h2>
      ${state.products.map(p => `
        <p>
          ${safe(p.name)} : ${p.stock} unité(s) —
          ${money(p.salePrice, p.currency || "USD")}
        </p>
      `).join("") || "<p>Aucun stock disponible.</p>"}
    </section>
  `;
}

function settingsPage() {
  return `
    <section>
      <h2>Paramètres du site</h2>

      <form id="settings-form">
        <label>Nom du site</label>
        <input name="siteName" value="${safe(state.siteName)}" required>

        <label>Devise par défaut pour les nouveaux articles</label>
        <select name="currency">
          ${currencyOptions(currentCurrency())}
        </select>

        <button type="submit">Enregistrer les paramètres</button>
      </form>
    </section>

    <section>
      <h2>Taux de change</h2>
      <p>
        Saisissez la valeur d'une unité de chaque devise en francs congolais.
        Exemple : si 1 USD vaut 2 800 CDF, saisissez 2800.
      </p>

      <form id="rates-form">
        ${SUPPORTED_CURRENCIES.filter(c => c !== "CDF").map(currency => `
          <label>1 ${currency} = combien de CDF ?</label>
          <input
            name="rate_${currency}"
            type="number"
            min="0.000001"
            step="any"
            value="${safe(getRate(currency) || "")}"
            required
          >
        `).join("")}

        <p><b>1 CDF = 1 CDF</b></p>
        <button type="submit">Enregistrer les taux</button>
      </form>

      <small>
        Les taux initiaux sont provisoires. Vérifiez les cours réels
        avant toute opération. Une modification des taux n'altère pas
        les taux déjà enregistrés dans les ventes.
      </small>
    </section>

    <section>
      <h2>Sauvegarde des données</h2>
      <p>Exporter une copie de vos données commerciales.</p>
      <button id="export-btn">Exporter les données</button>

      <p style="margin-top:15px">Restaurer une sauvegarde JSON.</p>
      <input type="file" id="import-file" accept=".json,application/json">
      <button id="import-btn">Importer la sauvegarde</button>
    </section>
  `;
}

function render() {
  if (supabase && !authSession) {
    app.innerHTML = `
      <main style="max-width:480px;margin:35px auto;padding:20px">
        <section>
          <h1>REHOBOTH GROUP</h1>
          <h2>Connexion — BUSINESS CONTROL</h2>
          <p>Connectez-vous avec votre compte administrateur.</p>

          <form id="login-form">
            <label>Adresse e-mail</label>
            <input name="email" type="email"
              autocomplete="username" required>

            <label>Mot de passe</label>
            <input name="password" type="password"
              autocomplete="current-password" required>

            <button type="submit">Se connecter</button>
          </form>

          <p style="font-size:13px">
            Vos données commerciales locales ne sont pas supprimées.
          </p>
        </section>
      </main>
    `;
    return;
  }

  const pages = {
    dashboard,
    products: productsPage,
    sales: salesPage,
    reports: reportsPage,
    settings: settingsPage
  };

  app.innerHTML = `
    ${header()}
    <main>
      ${pages[activePage]()}
    </main>
    <footer>
      <p>REHOBOTH GROUP © 2026</p>
      <p>Discipline • Vision • Intégrité</p>
    </footer>
  `;
}

app.addEventListener("click", event => {
  if (event.target.closest("#logout-btn") && supabase) {
    supabase.auth.signOut().then(({ error }) => {
      if (error) notify("Déconnexion impossible : " + error.message);
    });
    return;
  }

  const pageButton = event.target.closest("[data-page]");

  if (pageButton) {
    activePage = pageButton.dataset.page;
    render();
    return;
  }

  const deleteButton = event.target.closest("[data-delete-product]");

  if (deleteButton) {
    const productId = deleteButton.dataset.deleteProduct;

    if (state.sales.some(s => s.productId === productId)) {
      notify("Impossible : cet article possède un historique de ventes.");
      return;
    }

    if (confirm("Supprimer définitivement cet article ?")) {
      state.products = state.products.filter(p => p.id !== productId);
      persist();
      render();
      notify("Article supprimé.");
    }
    return;
  }

  if (event.target.closest("#export-btn")) {
    exportData();
    return;
  }

  if (event.target.closest("#import-btn")) {
    const file = document.getElementById("import-file").files[0];

    if (!file) {
      notify("Choisissez d'abord un fichier.");
      return;
    }

    importData(file)
      .then(data => {
        state = data;
        render();
        notify("Sauvegarde restaurée.");
      })
      .catch(error => notify(error.message));
  }
});

app.addEventListener("submit", async event => {
  event.preventDefault();

  const form = event.target;

  if (form.id === "login-form") {
    const values = new FormData(form);

    const { data, error } = await supabase.auth.signInWithPassword({
      email: String(values.get("email")).trim(),
      password: String(values.get("password"))
    });

    if (error) {
      notify("Connexion refusée : vérifiez vos identifiants.");
      return;
    }

    authSession = data.session;
    await loadRemoteContext();
    render();
    notify("Connexion réussie.");
    return;
  }

  const data = new FormData(form);

  if (form.id === "product-form") {
    const name = String(data.get("name")).trim();
    const purchasePrice = Number(data.get("purchasePrice"));
    const salePrice = Number(data.get("salePrice"));
    const stock = Number(data.get("stock"));
    const minStock = Number(data.get("minStock"));
    const currency = String(data.get("currency"));

    if (
      !name ||
      !SUPPORTED_CURRENCIES.includes(currency) ||
      !Number.isFinite(purchasePrice) || purchasePrice < 0 ||
      !Number.isFinite(salePrice) || salePrice < 0 ||
      !Number.isInteger(stock) || stock < 0 ||
      !Number.isInteger(minStock) || minStock < 0
    ) {
      notify("Vérifiez les informations saisies.");
      return;
    }

    const rate = getRate(currency);

    if (rate <= 0) {
      notify("Configurez d'abord le taux de cette devise.");
      return;
    }

    state.products.push({
      id: id(),
      name,
      purchasePrice,
      salePrice,
      currency,
      stock,
      minStock,
      createdAt: new Date().toISOString()
    });

    persist();
    render();
    notify("Article enregistré avec succès.");
    return;
  }

  if (form.id === "sale-form") {
    const productId = data.get("productId");
    const quantity = Number(data.get("quantity"));

    const product = state.products.find(p => p.id === productId);

    if (
      !product ||
      !Number.isInteger(quantity) ||
      quantity <= 0 ||
      quantity > product.stock
    ) {
      notify("Stock insuffisant ou quantité invalide.");
      return;
    }

    const currency = product.currency || "USD";
    const rate = getRate(currency);

    if (rate <= 0) {
      notify("Taux de change manquant pour " + currency + ".");
      return;
    }

    const total = Number(product.salePrice) * quantity;

    state.sales.push({
      id: id(),
      productId: product.id,
      productName: product.name,
      quantity,
      unitPrice: product.salePrice,
      purchasePrice: product.purchasePrice,
      total,
      currency,
      exchangeRateCdfPerUnit: rate,
      date: new Date().toISOString(),
      site: state.siteName
    });

    product.stock -= quantity;

    persist();
    render();
    notify("Vente enregistrée avec succès.");
    return;
  }

  if (form.id === "settings-form") {
    const siteName = String(data.get("siteName")).trim();
    const currency = String(data.get("currency"));

    if (!siteName || !SUPPORTED_CURRENCIES.includes(currency)) {
      notify("Vérifiez les paramètres.");
      return;
    }

    state.siteName = siteName;
    state.settings.currency = currency;

    persist();
    render();
    notify("Paramètres enregistrés.");
    return;
  }

  if (form.id === "rates-form") {
    const newRates = { ...state.settings.exchangeRates };

    for (const currency of SUPPORTED_CURRENCIES) {
      if (currency === "CDF") continue;

      const rate = Number(data.get("rate_" + currency));

      if (!Number.isFinite(rate) || rate <= 0) {
        notify("Tous les taux doivent être supérieurs à zéro.");
        return;
      }

      newRates[currency] = rate;
    }

    newRates.CDF = 1;
    state.settings.exchangeRates = newRates;

    persist();
    render();
    notify("Taux de change enregistrés.");
  }
});

render();

if (authSession) {
  loadRemoteContext();
}

const status = document.getElementById("app-status");

if (status) {
  status.textContent = "Application initialisée.";
}
