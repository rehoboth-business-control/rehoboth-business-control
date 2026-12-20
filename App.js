
import {
  loadData,
  saveData,
  exportData,
  importData
} from "./db.js";

// Connexion sécurisée Supabase (la gestion locale reste disponible hors ligne).
const SUPABASE_URL = "https://jwhpzqggmyojenffxsgj.supabase.co";
const SUPABASE_KEY = "sb_publishable_iVWPQiYi187MqC931drdGA_744CkoOW";
let supabase = null;
let authSession = null;

try {
  const { createClient } = await import("https://esm.sh/@supabase/supabase-js@2");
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
  console.warn("Connexion distante indisponible : mode local conservé.", error);
}


let state = loadData();
let activePage = "dashboard";
let remoteContext = null;
let remoteStatus = "Connexion distante en attente.";
let businessUnits = [];
let accountingData = { accounts: [], journals: [], fiscalYears: [], entries: [] };
let accountingUnitId = null;
let accountingError = "";
let accountingUnitRole = null;

async function loadRemoteContext() {
  if (!supabase || !authSession?.user?.id) {
    remoteContext = null;
    remoteStatus = "Mode local : connexion distante indisponible.";
    return;
  }

  remoteStatus = "Vérification de l'espace REHOBOTH GROUP...";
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
      throw new Error("Aucune appartenance à REHOBOTH GROUP pour ce compte.");
    }

    const { data: sites, error: siteError } = await supabase
      .from("sites")
      .select("id, name, active")
      .eq("organization_id", membership.organization_id)
      .eq("active", true);

    if (siteError) throw siteError;

    const { data: units, error: unitsError } = await supabase
      .from("business_units")
      .select("id, code, name, active")
      .eq("organization_id", membership.organization_id)
      .eq("active", true)
      .order("name");
    if (unitsError) throw unitsError;
    businessUnits = units || [];
    if (!accountingUnitId && businessUnits.length) accountingUnitId = businessUnits[0].id;

    const selectedSite = (sites || []).find(
      site => site.name === state.siteName
    ) || (sites || [])[0];

    if (!selectedSite) {
      throw new Error("Aucun site actif n'est associé à REHOBOTH GROUP.");
    }

    const { data: products, error: productsError } = await supabase
      .from("products")
      .select("id, name, purchase_price, selling_price, site_stock(quantity, site_id)")
      .eq("organization_id", membership.organization_id)
      .eq("active", true);

    if (productsError) throw productsError;

    const { data: sales, error: salesError } = await supabase
      .from("sales")
      .select("id, reference, total_amount, status, created_at, sale_items(product_id, quantity, unit_price, purchase_price, subtotal)")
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

    await loadAccountingData();

    remoteStatus = "Connecté à Supabase — " + selectedSite.name;
  } catch (error) {
    remoteContext = null;
    remoteStatus = "Synchronisation non activée : " + error.message;
    console.error("Erreur de lecture Supabase :", error);
  }

  render();
}

const app = document.getElementById("app");

function id() {
  return crypto.randomUUID
    ? crypto.randomUUID()
    : Date.now().toString(36) + Math.random().toString(36).slice(2);
}

function money(value) {
  return moneyIn(value, state.settings.currency || "USD");
}

function moneyIn(value, currency) {
  return new Intl.NumberFormat("fr-FR", {
    style: "currency",
    currency
  }).format(Number(value) || 0);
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

function notify(message) {
  let box = document.getElementById("notification");

  if (!box) {
    box = document.createElement("div");
    box.id = "notification";
    box.style.cssText =
      "position:fixed;bottom:20px;left:10%;width:80%;" +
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

function persist() {
  saveData(state);
}

function header() {
  return `
    <header>
      <h1>REHOBOTH GROUP</h1>
      <p>BUSINESS CONTROL</p>
      <small>${safe(state.siteName)}</small>
      <p style="font-size:12px;color:#d5a642">${safe(remoteStatus)}</p>
      ${supabase && authSession ? '<button id="logout-btn" type="button">Déconnexion</button>' : ""}
    </header>

    <nav style="display:flex;gap:6px;flex-wrap:wrap;padding:12px;background:#1c2b4b">
      ${[
        ["dashboard", "Accueil"],
        ["products", "Articles"],
        ["sales", "Ventes"],
        ["reports", "Rapports"],
        ["accounting", "Comptabilité"],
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
  const revenue = state.sales.reduce(
    (sum, sale) => sum + Number(sale.total || 0), 0
  );

  const quantity = state.sales.reduce(
    (sum, sale) => sum + Number(sale.quantity || 0), 0
  );

  const stock = state.products.reduce(
    (sum, product) => sum + Number(product.stock || 0), 0
  );

  const lowStock = state.products.filter(
    product => product.stock <= product.minStock
  );

  return `
    <section>
      <h2>Tableau de bord</h2>
      <p>Bienvenue dans votre espace de gestion commerciale.</p>
      <p><b>Site :</b> ${safe(state.siteName)}</p>
      <p><b>État du serveur :</b> ${safe(remoteStatus)}</p>
      ${remoteContext ? `
        <p><b>Organisation :</b> REHOBOTH GROUP</p>
        <p><b>Votre rôle :</b> ${safe(remoteContext.role)}</p>
        <p><b>Articles dans Supabase :</b> ${remoteContext.products.length}</p>
        <p><b>Ventes récentes dans Supabase :</b> ${remoteContext.sales.length}</p>
      ` : ""}
    </section>

    <section>
      <h2>Situation commerciale</h2>
      <p>Chiffre d'affaires : <b>${money(revenue)}</b></p>
      <p>Articles enregistrés : <b>${state.products.length}</b></p>
      <p>Unités en stock : <b>${stock}</b></p>
      <p>Unités vendues : <b>${quantity}</b></p>
      <p>Nombre de ventes : <b>${state.sales.length}</b></p>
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
        <p>${safe(s.productName)} — ${s.quantity} unité(s) — ${money(s.total)}</p>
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

      ${state.products.map(p => `
        <div style="border-bottom:1px solid #ddd;padding:12px 0">
          <b>${safe(p.name)}</b>
          <p>Stock : ${p.stock}</p>
          <p>Prix d'achat : ${money(p.purchasePrice)}</p>
          <p>Prix de vente : ${money(p.salePrice)}</p>
          <p>Marge unitaire : ${money(p.salePrice - p.purchasePrice)}</p>
          <button data-delete-product="${safe(p.id)}"
            style="background:#c0392b">
            Supprimer
          </button>
        </div>
      `).join("") || "<p>Aucun article enregistré.</p>"}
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
              ${safe(p.name)} — Stock : ${p.stock}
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
      ${state.sales.slice().reverse().map(s => `
        <div style="border-bottom:1px solid #ddd;padding:12px 0">
          <b>${safe(s.productName)}</b>
          <p>Quantité : ${s.quantity}</p>
          <p>Total : ${money(s.total)}</p>
          <small>${safe(s.date)}</small>
        </div>
      `).join("") || "<p>Aucune vente enregistrée.</p>"}
    </section>
  `;
}

function reportsPage() {
  const revenue = state.sales.reduce(
    (sum, s) => sum + Number(s.total || 0), 0
  );

  const profit = state.sales.reduce(
    (sum, s) => sum +
      (Number(s.unitPrice) - Number(s.purchasePrice)) *
      Number(s.quantity), 0
  );

  const expenses = state.sales.reduce(
    (sum, s) => sum +
      Number(s.purchasePrice) * Number(s.quantity), 0
  );

  return `
    <section>
      <h2>Rapport commercial</h2>
      <p>Chiffre d'affaires : <b>${money(revenue)}</b></p>
      <p>Coût des articles vendus : ${money(expenses)}</p>
      <p>Marge brute estimée : <b>${money(profit)}</b></p>
      <p>Nombre de transactions : ${state.sales.length}</p>
    </section>

    <section>
      <h2>État du stock</h2>
      ${state.products.map(p => `
        <p>${safe(p.name)} : ${p.stock} unité(s)</p>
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

        <label>Devise</label>
        <select name="currency">
          <option value="USD" ${state.settings.currency === "USD" ? "selected" : ""}>USD</option>
          <option value="CDF" ${state.settings.currency === "CDF" ? "selected" : ""}>CDF</option>
          <option value="EUR" ${state.settings.currency === "EUR" ? "selected" : ""}>EUR</option>
        </select>

        <button type="submit">Enregistrer les paramètres</button>
      </form>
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



async function loadAccountingData() {
  accountingError = "";
  if (!supabase || !remoteContext || !remoteContext.organizationId || !accountingUnitId) {
    accountingData = { accounts: [], journals: [], fiscalYears: [], entries: [] };
    return;
  }
  try {
    const org = remoteContext.organizationId;
    const unit = accountingUnitId;
    const { data: unitMembership, error: unitMembershipError } = await supabase.from("business_unit_members").select("role").eq("user_id", authSession.user.id).eq("business_unit_id", unit).maybeSingle();
    if (unitMembershipError) throw unitMembershipError;
    accountingUnitRole = unitMembership?.role || null;
    const results = await Promise.all([
      supabase.from("accounting_accounts").select("id, account_number, account_name, account_class, is_detail, is_active").eq("organization_id", org).eq("is_active", true).order("account_number"),
      supabase.from("accounting_journals").select("id, code, name, journal_type, business_unit_id").eq("organization_id", org).eq("business_unit_id", unit).order("code"),
      supabase.from("accounting_fiscal_years").select("id, name, start_date, end_date, status, business_unit_id").eq("organization_id", org).eq("business_unit_id", unit).order("start_date", { ascending: false }),
      supabase.from("accounting_entries").select("id, entry_number, entry_date, description, reference, status, journal_id, fiscal_year_id, currency, exchange_rate_cdf_per_usd, accounting_entry_lines(id, account_id, description, debit, credit)").eq("organization_id", org).eq("business_unit_id", unit).order("entry_date", { ascending: false }).limit(100)
    ]);
    for (const result of results) if (result.error) throw result.error;
    accountingData = {
      accounts: results[0].data || [],
      journals: results[1].data || [],
      fiscalYears: results[2].data || [],
      entries: results[3].data || []
    };
  } catch (error) {
    accountingError = error.message || "Chargement comptable impossible.";
    accountingData = { accounts: [], journals: [], fiscalYears: [], entries: [] };
    console.error("Comptabilité :", error);
  }
}

async function changeAccountingUnit(unitId) {
  accountingUnitId = unitId;
  await loadAccountingData();
  render();
}

function accountingPage() {
  const unit = businessUnits.find(item => item.id === accountingUnitId);
  const orgWideManager = ["pdg", "admin"].includes(remoteContext?.role);
  const canManageUnit = orgWideManager || ["unit_manager", "accountant"].includes(accountingUnitRole);
  const canManageChart = orgWideManager;
  const convertedTotals = accountingData.entries.reduce((totals, entry) => {
    const rate = Number(entry.exchange_rate_cdf_per_usd);
    const currency = entry.currency || "USD";
    for (const line of (entry.accounting_entry_lines || [])) {
      for (const side of ["debit", "credit"]) {
        const amount = Number(line[side] || 0);
        if (currency === "USD") {
          totals[side + "USD"] += amount;
          if (Number.isFinite(rate) && rate > 0) totals[side + "CDF"] += amount * rate;
          else totals.missingCdfRate++;
        } else if (currency === "CDF" && Number.isFinite(rate) && rate > 0) {
          totals[side + "CDF"] += amount;
          totals[side + "USD"] += amount / rate;
        }
      }
    }
    return totals;
  }, { debitUSD: 0, creditUSD: 0, debitCDF: 0, creditCDF: 0, missingCdfRate: 0 });
  const journalName = journalId => accountingData.journals.find(item => item.id === journalId)?.name || "—";
  const yearName = yearId => accountingData.fiscalYears.find(item => item.id === yearId)?.name || "—";
  let html = "";
  html += "<section><h2>Comptabilité SYSCOHADA</h2><p>Consultation comptable de REHOBOTH GROUP.</p>";
  html += "<label>Unité d'affaires</label><select id=\"accounting-unit\">";
  html += businessUnits.map(item => "<option value=\"" + safe(item.id) + "\" " + (item.id === accountingUnitId ? "selected" : "") + ">" + safe(item.name) + " (" + safe(item.code) + ")</option>").join("");
  html += "</select><p><b>Unité sélectionnée :</b> " + safe(unit ? unit.name : "Aucune unité") + "</p>";
  if (accountingError) html += "<p style=\"color:#c0392b\">Erreur de lecture : " + safe(accountingError) + "</p>";
  html += "</section>";
  html += "<section><h2>Vue d'ensemble</h2>";
  html += "<p>Comptes actifs : <b>" + accountingData.accounts.length + "</b></p>";
  html += "<p>Journaux : <b>" + accountingData.journals.length + "</b></p>";
  html += "<p>Exercices : <b>" + accountingData.fiscalYears.length + "</b></p>";
  html += "<p>Écritures récentes : <b>" + accountingData.entries.length + "</b></p>";
  html += "<p>Total débit : <b>" + moneyIn(convertedTotals.debitUSD, "USD") + "</b> · Total crédit : <b>" + moneyIn(convertedTotals.creditUSD, "USD") + "</b></p>";
  html += "<p>Équivalent CDF — débit : <b>" + moneyIn(convertedTotals.debitCDF, "CDF") + "</b> · crédit : <b>" + moneyIn(convertedTotals.creditCDF, "CDF") + "</b></p>";
  html += "<small>Totaux calculés sur les 100 dernières écritures chargées. Les anciennes écritures sans taux historique ne sont pas converties en CDF.</small></section>";
  html += "<section><h2>Plan comptable</h2>";
  html += accountingData.accounts.length ? accountingData.accounts.map(a => "<p><b>" + safe(a.account_number) + " — " + safe(a.account_name) + "</b><br><small>Classe " + a.account_class + " · " + (a.is_detail ? "Compte de détail" : "Compte collectif") + "</small></p>").join("") : "<p>Aucun compte actif enregistré. Le plan comptable devra être initialisé avant la saisie.</p>";
  html += "</section><section><h2>Journaux de l'unité</h2>";
  html += accountingData.journals.length ? accountingData.journals.map(j => "<p><b>" + safe(j.code) + " — " + safe(j.name) + "</b> · " + safe(j.journal_type) + "</p>").join("") : "<p>Aucun journal configuré pour cette unité.</p>";
  html += "</section><section><h2>Exercices comptables</h2>";
  html += accountingData.fiscalYears.length ? accountingData.fiscalYears.map(y => "<p><b>" + safe(y.name) + "</b> · " + safe(y.start_date) + " au " + safe(y.end_date) + " · " + (y.status === "open" ? "Ouvert" : "Clôturé") + "</p>").join("") : "<p>Aucun exercice comptable configuré pour cette unité.</p>";
  html += "</section><section><h2>Dernières écritures</h2>";
  html += accountingData.entries.length ? accountingData.entries.map(e => {
    const lines = e.accounting_entry_lines || [];
    const debit = lines.reduce((n, line) => n + Number(line.debit || 0), 0);
    const credit = lines.reduce((n, line) => n + Number(line.credit || 0), 0);
    const postingAction = e.status === "draft" && canManageUnit
      ? "<p><button type=\"button\" data-post-accounting-entry=\"" + safe(e.id) + "\">Valider l’écriture</button></p>"
      : "";
    const currency = e.currency || "USD";
    const rate = Number(e.exchange_rate_cdf_per_usd);
    const conversion = Number.isFinite(rate) && rate > 0
      ? "<p>Taux enregistré : 1 USD = " + rate.toLocaleString("fr-FR") + " CDF</p><p>Équivalent : " + moneyIn(currency === "USD" ? debit * rate : debit / rate, currency === "USD" ? "CDF" : "USD") + " débit · " + moneyIn(currency === "USD" ? credit * rate : credit / rate, currency === "USD" ? "CDF" : "USD") + " crédit</p>"
      : "<p><small>Taux historique non renseigné : conversion CDF indisponible.</small></p>";
    return "<div style=\"border-bottom:1px solid #ddd;padding:12px 0\"><b>" + safe(e.entry_number) + " — " + safe(e.description) + "</b><p>" + safe(e.entry_date) + " · " + safe(journalName(e.journal_id)) + " · Exercice : " + safe(yearName(e.fiscal_year_id)) + "</p><p>Devise d’origine : <b>" + safe(currency) + "</b> · Statut : <b>" + safe(e.status) + "</b> · Débit : " + moneyIn(debit, currency) + " · Crédit : " + moneyIn(credit, currency) + "</p>" + conversion + "<small>" + lines.length + " ligne(s)</small>" + postingAction + "</div>";
  }).join("") : "<p>Aucune écriture comptable enregistrée.</p>";
  if (canManageChart) {
    html += "<section><h2>Créer un compte comptable</h2><form id=\"accounting-account-form\"><label>Numéro</label><input name=\"account_number\" required><label>Intitulé</label><input name=\"account_name\" required><label>Classe SYSCOHADA (1 à 9)</label><input name=\"account_class\" type=\"number\" min=\"1\" max=\"9\" step=\"1\" required><label><input name=\"is_detail\" type=\"checkbox\" checked> Compte de détail</label><button type=\"submit\">Créer le compte</button></form></section>";
  }
  if (canManageUnit) {
    html += "<section><h2>Configurer l’unité</h2><form id=\"accounting-journal-form\"><h3>Nouveau journal</h3><label>Code</label><input name=\"code\" required><label>Nom</label><input name=\"name\" required><label>Type</label><input name=\"journal_type\" required><button type=\"submit\">Créer le journal</button></form>";
    html += "<form id=\"accounting-year-form\"><h3>Nouvel exercice</h3><label>Nom</label><input name=\"name\" required><label>Début</label><input name=\"start_date\" type=\"date\" required><label>Fin</label><input name=\"end_date\" type=\"date\" required><button type=\"submit\">Créer l’exercice ouvert</button></form></section>";
    const detailOptions = accountingData.accounts.filter(a => a.is_detail && a.is_active).map(a => "<option value=\"" + safe(a.id) + "\">" + safe(a.account_number) + " — " + safe(a.account_name) + "</option>").join("");
    const journalOptions = accountingData.journals.map(j => "<option value=\"" + safe(j.id) + "\">" + safe(j.code) + " — " + safe(j.name) + "</option>").join("");
    const yearOptions = accountingData.fiscalYears.filter(y => y.status === "open").map(y => "<option value=\"" + safe(y.id) + "\">" + safe(y.name) + " (" + safe(y.start_date) + " – " + safe(y.end_date) + ")</option>").join("");
    html += "<section><h2>Préparer une écriture en brouillon</h2><form id=\"accounting-entry-form\"><label>Numéro de pièce</label><input name=\"entry_number\" required><label>Date</label><input name=\"entry_date\" type=\"date\" required><label>Journal</label><select name=\"journal_id\" required><option value=\"\">Choisir</option>" + journalOptions + "</select><label>Exercice ouvert</label><select name=\"fiscal_year_id\" required><option value=\"\">Choisir</option>" + yearOptions + "</select><label>Libellé</label><input name=\"description\" required><label>Devise de l’écriture</label><select name=\"currency\" required><option value=\"USD\">USD — Dollar américain</option><option value=\"CDF\">CDF — Franc congolais</option></select><label>Taux de change (CDF pour 1 USD)</label><input name=\"exchange_rate_cdf_per_usd\" type=\"number\" min=\"0.000001\" step=\"0.000001\" required placeholder=\"Ex. 2800\"><small>Saisir le taux applicable à la date de l’opération, même pour une écriture en USD.</small>";
    html += "<h3>Ligne 1</h3><label>Compte</label><select name=\"account1\" required><option value=\"\">Choisir</option>" + detailOptions + "</select><label>Débit</label><input name=\"debit1\" type=\"number\" min=\"0\" step=\"0.01\" value=\"0\" required><label>Crédit</label><input name=\"credit1\" type=\"number\" min=\"0\" step=\"0.01\" value=\"0\" required>";
    html += "<h3>Ligne 2</h3><label>Compte</label><select name=\"account2\" required><option value=\"\">Choisir</option>" + detailOptions + "</select><label>Débit</label><input name=\"debit2\" type=\"number\" min=\"0\" step=\"0.01\" value=\"0\" required><label>Crédit</label><input name=\"credit2\" type=\"number\" min=\"0\" step=\"0.01\" value=\"0\" required><button type=\"submit\">Enregistrer en brouillon</button></form><p>La validation définitive est contrôlée par la procédure sécurisée.</p></section>";
  } else {
    html += "<section><h2>Lecture seule</h2><p>Votre compte ne dispose pas des droits de gestion comptable pour cette unité.</p></section>";
  }
  html += "<section><h2>Contrôle et sécurité</h2><p>Les écritures sont enregistrées en brouillon. Leur validation définitive est réservée aux utilisateurs autorisés et passe par le contrôle sécurisé Supabase.</p><p>Les écritures validées sont verrouillées et doivent être corrigées par contre-passation.</p></section>";
  return html;
}


function render() {
  if (supabase && !authSession) {
    app.innerHTML = `
      <main style="max-width:480px;margin:35px auto;padding:20px">
        <section>
          <h1>REHOBOTH GROUP</h1>
          <h2>Connexion — BUSINESS CONTROL</h2>
          <p>Connectez-vous avec le compte administrateur créé dans Supabase.</p>
          <form id="login-form">
            <label>Adresse e-mail</label>
            <input name="email" type="email" autocomplete="username" required>
            <label>Mot de passe</label>
            <input name="password" type="password" autocomplete="current-password" required>
            <button type="submit">Se connecter</button>
          </form>
          <p style="font-size:13px">Vos données commerciales locales ne sont pas supprimées.</p>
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
    accounting: accountingPage,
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

app.addEventListener("change", event => {
  if (event.target.id === "accounting-unit") changeAccountingUnit(event.target.value);
});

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

  const postingButton = event.target.closest("[data-post-accounting-entry]");
  if (postingButton) {
    const entryId = postingButton.dataset.postAccountingEntry;
    if (!supabase || !authSession) {
      notify("Connexion Supabase obligatoire pour valider une écriture.");
      return;
    }
    if (!confirm("Confirmer la validation définitive de cette écriture ? Elle ne pourra plus être modifiée directement.")) return;
    postingButton.disabled = true;
    (async () => {
      const { error } = await supabase.rpc("post_accounting_entry", {
        p_entry_id: entryId
      });
      if (error) {
        notify("Validation refusée : " + error.message);
        postingButton.disabled = false;
        return;
      }
      await loadAccountingData();
      render();
      notify("Écriture validée avec succès. Elle est désormais verrouillée.");
    })().catch(error => {
      notify("Erreur pendant la validation : " + error.message);
      postingButton.disabled = false;
    });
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
      notify("Connexion refusée : vérifiez l'adresse e-mail et le mot de passe.");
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

    if (
      !name || purchasePrice < 0 || salePrice < 0 ||
      !Number.isInteger(stock) || stock < 0 ||
      !Number.isInteger(minStock) || minStock < 0
    ) {
      notify("Vérifiez les informations saisies.");
      return;
    }

    state.products.push({
      id: id(),
      name,
      purchasePrice,
      salePrice,
      stock,
      minStock,
      createdAt: new Date().toISOString()
    });

    persist();
    render();
    notify("Article enregistré avec succès.");
  }

  if (form.id === "sale-form") {
    const productId = data.get("productId");
    const quantity = Number(data.get("quantity"));

    const product = state.products.find(
      p => p.id === productId
    );

    if (
      !product ||
      !Number.isInteger(quantity) ||
      quantity <= 0 ||
      quantity > product.stock
    ) {
      notify("Stock insuffisant ou quantité invalide.");
      return;
    }

    const total = product.salePrice * quantity;

    state.sales.push({
      id: id(),
      productId: product.id,
      productName: product.name,
      quantity,
      unitPrice: product.salePrice,
      purchasePrice: product.purchasePrice,
      total,
      date: new Date().toISOString(),
      site: state.siteName
    });

    product.stock -= quantity;

    persist();
    render();
    notify("Vente enregistrée avec succès.");
  }

  if (form.id === "accounting-account-form") {
    if (!["pdg", "admin"].includes(remoteContext?.role)) { notify("Droit insuffisant pour modifier le plan comptable."); return; }
    const account_number=String(data.get("account_number")).trim(), account_name=String(data.get("account_name")).trim(), account_class=Number(data.get("account_class"));
    if (!account_number || !account_name || !Number.isInteger(account_class) || account_class<1 || account_class>9) { notify("Vérifiez les informations du compte."); return; }
    const {error}=await supabase.from("accounting_accounts").insert({organization_id:remoteContext.organizationId,account_number,account_name,account_class,is_detail:data.has("is_detail"),is_active:true});
    if(error){notify("Création impossible : "+error.message);return;} await loadAccountingData();render();notify("Compte comptable créé.");return;
  }
  if (form.id === "accounting-journal-form") {
    if (!(["pdg","admin"].includes(remoteContext?.role) || ["unit_manager","accountant"].includes(accountingUnitRole))) {notify("Droit insuffisant.");return;}
    const code=String(data.get("code")).trim(), name=String(data.get("name")).trim(), journal_type=String(data.get("journal_type")).trim();
    if(!code||!name||!journal_type){notify("Tous les champs sont obligatoires.");return;}
    const {error}=await supabase.from("accounting_journals").insert({organization_id:remoteContext.organizationId,business_unit_id:accountingUnitId,code,name,journal_type});
    if(error){notify("Création du journal impossible : "+error.message);return;} await loadAccountingData();render();notify("Journal créé.");return;
  }
  if (form.id === "accounting-year-form") {
    if (!(["pdg","admin"].includes(remoteContext?.role) || ["unit_manager","accountant"].includes(accountingUnitRole))) {notify("Droit insuffisant.");return;}
    const name=String(data.get("name")).trim(), start_date=String(data.get("start_date")), end_date=String(data.get("end_date"));
    if(!name||!start_date||!end_date||end_date<start_date){notify("Dates invalides.");return;}
    const {error}=await supabase.from("accounting_fiscal_years").insert({organization_id:remoteContext.organizationId,business_unit_id:accountingUnitId,name,start_date,end_date,status:"open"});
    if(error){notify("Création de l’exercice impossible : "+error.message);return;} await loadAccountingData();render();notify("Exercice ouvert créé.");return;
  }
  if (form.id === "accounting-entry-form") {
    if (!(["pdg","admin"].includes(remoteContext?.role) || ["unit_manager","accountant"].includes(accountingUnitRole))) {notify("Droit insuffisant.");return;}
    const entry_number=String(data.get("entry_number")).trim(), entry_date=String(data.get("entry_date")), journal_id=String(data.get("journal_id")), fiscal_year_id=String(data.get("fiscal_year_id")), description=String(data.get("description")).trim();
    const currency=String(data.get("currency")), exchange_rate_cdf_per_usd=Number(data.get("exchange_rate_cdf_per_usd"));
    const year=accountingData.fiscalYears.find(y=>y.id===fiscal_year_id&&y.status==="open"), journal=accountingData.journals.find(j=>j.id===journal_id);
    const lines=[1,2].map(n=>({account_id:String(data.get("account"+n)),debit:Number(data.get("debit"+n)),credit:Number(data.get("credit"+n))}));
    const valid=lines.every(line=>{const a=accountingData.accounts.find(x=>x.id===line.account_id&&x.is_active&&x.is_detail);return a&&Number.isFinite(line.debit)&&Number.isFinite(line.credit)&&line.debit>=0&&line.credit>=0&&((line.debit>0&&line.credit===0)||(line.credit>0&&line.debit===0));});
    const debit=lines.reduce((n,x)=>n+x.debit,0), credit=lines.reduce((n,x)=>n+x.credit,0);
    if(!entry_number||!entry_date||!description||!["USD","CDF"].includes(currency)||!Number.isFinite(exchange_rate_cdf_per_usd)||exchange_rate_cdf_per_usd<=0||!year||!journal||!valid||debit<=0||Math.abs(debit-credit)>0.000001||entry_date<year.start_date||entry_date>year.end_date){notify("Écriture refusée : vérifiez devise, taux positif, comptes, montants équilibrés, journal et dates.");return;}
    const {data:created,error:entryError}=await supabase.from("accounting_entries").insert({organization_id:remoteContext.organizationId,business_unit_id:accountingUnitId,fiscal_year_id,journal_id,entry_number,entry_date,description,currency,exchange_rate_cdf_per_usd,status:"draft"}).select("id").single();
    if(entryError){notify("Création du brouillon impossible : "+entryError.message);return;}
    const payload=lines.map((x,i)=>({entry_id:created.id,account_id:x.account_id,debit:x.debit,credit:x.credit,organization_id:remoteContext.organizationId,description:description+" (ligne "+(i+1)+")"}));
    const {error:lineError}=await supabase.from("accounting_entry_lines").insert(payload);
    if(lineError){notify("Brouillon créé, mais erreur d’enregistrement des lignes. Ne pas valider. "+lineError.message);await loadAccountingData();render();return;}
    await loadAccountingData();render();notify("Écriture équilibrée enregistrée en brouillon, non validée.");return;
  }
  if (form.id === "settings-form") {
    state.siteName = String(data.get("siteName")).trim();
    state.settings.currency = data.get("currency");

    persist();
    render();
    notify("Paramètres enregistrés.");
  }
});

render();
if (authSession) loadRemoteContext();

const status = document.getElementById("app-status");
if (status) {
  status.textContent = "Application initialisée.";
}
