
import { motivationForDate } from "./daily-motivations.js";
import {
  loadData,
  saveData,
  exportData,
  importData,
  SUPPORTED_CURRENCIES
} from "./db.js?v=20261231-23";

const SUPABASE_URL = "https://jwhpzqggmyojenffxsgj.supabase.co";
const SUPABASE_KEY = "sb_publishable_iVWPQiYi187MqC931drdGA_744CkoOW";

let supabase = null;
let authSession = null;
let state = loadData();
let activePage = "dashboard";
let remoteContext = null;
let remoteStatus = "Connexion distante en attente.";
let saleInProgress = false;
let consolidatedSales = [];
const reportDateNow = new Date();
let reportDateFilter = reportDateNow.getFullYear() + '-' + String(reportDateNow.getMonth()+1).padStart(2,'0') + '-' + String(reportDateNow.getDate()).padStart(2,'0');
let selectedBusinessUnitId = "";
let moduleData = { cashRegisters: [], cashTransactions: [], purchaseRequests: [], requestItems: [], requestApprovals: [], purchaseOrders: [], purchaseOrderItems: [], purchaseReceipts: [], receiptItems: [], supplierDebts: [], supplierPayments: [], accounts: [], journals: [], fiscalYears: [], accountingEntries: [], accountingLines: [], errors: [] };
let selectedFiscalYearId = "";
let measurementUnits = [];
let teamMessages = [];
let teamChatError = "";
let teamChatChannel = null;
let offlineChatIdentity = null;

const CHAT_OUTBOX_KEY = "rehoboth_team_chat_outbox_v1";
let chatSyncInProgress = false;
function getChatOutbox() { try { return JSON.parse(localStorage.getItem(CHAT_OUTBOX_KEY) || "[]"); } catch { return []; } }
function saveChatOutbox(items) { localStorage.setItem(CHAT_OUTBOX_KEY, JSON.stringify(items)); }
function queueTeamMessage(message) {
  const userId = authSession?.user?.id || offlineChatIdentity?.userId;
  if (!userId || !remoteContext?.organizationId) throw new Error("Connectez-vous une première fois à REHOBOTH GROUP pour préparer des messages hors connexion.");
  const senderName = authSession?.user?.user_metadata?.full_name || authSession?.user?.user_metadata?.name || authSession?.user?.email?.split("@")[0] || offlineChatIdentity?.senderName || "Utilisateur";
  const item = { client_message_id: id(), organization_id: remoteContext.organizationId, sender_id: userId, sender_name: String(senderName).slice(0,100), message, created_at: new Date().toISOString(), local_status: "pending" };
  const outbox = getChatOutbox(); outbox.push(item); saveChatOutbox(outbox);
  teamMessages.push(item);
  saveOfflineSnapshot();
  render();
  return item;
}
async function flushTeamChatOutbox() {
  if (chatSyncInProgress || !navigator.onLine || !supabase || !authSession?.user?.id || !remoteContext?.organizationId) return;
  chatSyncInProgress = true;
  try {
    const outbox = getChatOutbox(), remaining = [];
    for (const item of outbox) {
      if (item.organization_id !== remoteContext.organizationId || item.sender_id !== authSession.user.id) { remaining.push(item); continue; }
      const { error } = await supabase.from("team_messages").upsert({
        client_message_id: item.client_message_id, organization_id: item.organization_id,
        sender_id: item.sender_id, sender_name: item.sender_name, message: item.message
      }, { onConflict: "client_message_id", ignoreDuplicates: true });
      if (error) { item.last_error = error.message; remaining.push(item); }
    }
    saveChatOutbox(remaining);
    await loadTeamMessages();
    if (remaining.length < outbox.length) notify("Messages en attente synchronisés.");
  } catch (error) { console.warn("Synchronisation du chat différée :", error); }
  finally { chatSyncInProgress = false; if (activePage === "team-chat") render(); }
}

const motivationTodayKey = "rehoboth_motivation_seen_" + new Date().toLocaleDateString("en-CA");
let motivationAccepted = localStorage.getItem(motivationTodayKey) === "1";
const OFFLINE_CACHE_KEY = "rehoboth_business_control_offline_v1";

function restoreOfflineSnapshot() {
  try {
    const raw = localStorage.getItem(OFFLINE_CACHE_KEY);
    if (!raw) return false;
    const cached = JSON.parse(raw);
    if (!cached || !cached.remoteContext?.organizationId) return false;
    remoteContext = cached.remoteContext;
    moduleData = { ...moduleData, ...(cached.moduleData || {}) };
    measurementUnits = Array.isArray(cached.measurementUnits) ? cached.measurementUnits : [];
    teamMessages = Array.isArray(cached.teamMessages) ? cached.teamMessages : [];
    offlineChatIdentity = cached.offlineChatIdentity || null;
    consolidatedSales = Array.isArray(cached.consolidatedSales) ? cached.consolidatedSales : [];
    const savedAt = cached.savedAt ? new Date(cached.savedAt).toLocaleString("fr-FR") : "date inconnue";
    remoteStatus = "Mode hors connexion — copie locale du " + savedAt + " (consultation)";
    return true;
  } catch (error) {
    console.warn("Copie hors connexion illisible :", error);
    return false;
  }
}

function saveOfflineSnapshot() {
  if (!remoteContext?.organizationId) return;
  try {
    const compactModuleData = { ...moduleData };
    compactModuleData.accountingEntries = (moduleData.accountingEntries || []).slice(-500);
    compactModuleData.accountingLines = (moduleData.accountingLines || []).slice(-3000);
    for (const key of ["purchaseRequests","requestItems","requestApprovals","purchaseOrders","purchaseOrderItems","purchaseReceipts","receiptItems","supplierDebts","supplierPayments","cashRegisters","cashTransactions"]) {
      if (Array.isArray(compactModuleData[key])) compactModuleData[key] = compactModuleData[key].slice(-300);
    }
    const snapshot = {
      savedAt: new Date().toISOString(),
      remoteContext: {
        ...remoteContext,
        products: (remoteContext.products || []).slice(0, 500),
        sales: (remoteContext.sales || []).slice(0, 500),
        sites: (remoteContext.sites || []).slice(0, 100),
        businessUnits: (remoteContext.businessUnits || []).slice(0, 100)
      },
      moduleData: compactModuleData,
      measurementUnits,
      teamMessages: teamMessages.slice(-150),
      offlineChatIdentity: authSession?.user?.id ? { userId: authSession.user.id, senderName: authSession.user.user_metadata?.full_name || authSession.user.user_metadata?.name || authSession.user.email?.split("@")[0] || "Utilisateur" } : offlineChatIdentity,
      consolidatedSales: consolidatedSales.slice(-1500)
    };
    localStorage.setItem(OFFLINE_CACHE_KEY, JSON.stringify(snapshot));
  } catch (error) {
    console.warn("Copie hors connexion non enregistrée (espace local) :", error);
  }
}

const APP_VERSION = "2026.12.31.23";
const app = document.getElementById("app");

const CURRENCIES = {
  USD: "Dollar américain",
  CDF: "Franc congolais",
  UGX: "Shilling ougandais",
  KES: "Shilling kényan",
  RWF: "Franc rwandais"
};

async function initializeSupabase() {
  try {
    const { createClient } = await import(
      "https://esm.sh/@supabase/supabase-js@2"
    );

    supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

    supabase.auth.onAuthStateChange((event, session) => {
      authSession = session;

      if (event === "SIGNED_IN" && session) {
        loadRemoteContext();
      } else if (event === "SIGNED_OUT" || !session) {
        localStorage.removeItem(OFFLINE_CACHE_KEY);
        remoteContext = null;
        remoteStatus = "Déconnecté de Supabase.";
        render();
      }
    });

    const { data, error } = await supabase.auth.getSession();
    if (error) throw error;
    authSession = data.session;

    if (authSession) {
      loadRemoteContext();
    } else {
      remoteStatus = "Connexion prête — authentification requise.";
      render();
    }
  } catch (error) {
    console.warn("Connexion distante indisponible.", error);
    remoteStatus = remoteContext
      ? "Mode hors connexion — copie locale disponible en consultation."
      : "Connexion distante indisponible — mode local.";
    render();
  }
}

function id() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  // Repli UUID v4 pour les navigateurs qui n'exposent pas crypto.randomUUID().
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, char => {
    const random = Math.random() * 16 | 0;
    return (char === "x" ? random : (random & 3 | 8)).toString(16);
  });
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
    render();
    return;
  }

  remoteStatus = "Synchronisation en cours — version " + APP_VERSION;
  console.info("REHOBOTH BUSINESS CONTROL", APP_VERSION);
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

    // Chargement en deux requêtes : évite toute dépendance à la
    // détection automatique d'une relation FK composée par PostgREST.
    const { data: unitLinks, error: unitLinksError } = await supabase
      .from("business_unit_sites")
      .select("business_unit_id")
      .eq("organization_id", membership.organization_id)
      .eq("site_id", selectedSite.id);

    if (unitLinksError) throw unitLinksError;

    const unitIds = [...new Set(
      (unitLinks || []).map(link => link.business_unit_id).filter(Boolean)
    )];

    if (!unitIds.length) {
      throw new Error("Aucune filiale associée à ce site dans business_unit_sites.");
    }

    const { data: unitsData, error: unitsError } = await supabase
      .from("business_units")
      .select("id, code, name, active")
      .eq("organization_id", membership.organization_id)
      .in("id", unitIds)
      .eq("active", true);

    if (unitsError) throw unitsError;

    const businessUnits = (unitsData || [])
      .filter(unit => unit && unit.active)
      .sort((a, b) => String(a.name || "").localeCompare(String(b.name || "")));

    if (!businessUnits.length) {
      throw new Error("Aucune filiale active associée à ce site.");
    }

    if (!businessUnits.some(
      unit => unit.id === selectedBusinessUnitId
    )) {
      selectedBusinessUnitId =
        businessUnits.find(unit => unit.code === "COMMERCE")?.id ||
        businessUnits[0].id;
    }

    const { data: products, error: productsError } = await supabase
      .from("products")
      .select(
        "id, name, purchase_price, selling_price, currency, site_stock(quantity, site_id)"
      )
      .eq("organization_id", membership.organization_id)
      .eq("active", true);

    if (productsError) throw productsError;

    const { data: measurementUnitsData, error: measurementUnitsError } = await supabase
      .from("measurement_units")
      .select("id, code, name, symbol, dimension, is_standard")
      .eq("organization_id", membership.organization_id)
      .order("dimension", { ascending: true })
      .order("name", { ascending: true });
    if (measurementUnitsError) throw measurementUnitsError;
    measurementUnits = measurementUnitsData || [];

    const { data: sales, error: salesError } = await supabase
      .from("sales")
      .select(`
        id,
        reference,
        total_amount,
        status,
        created_at,
        currency,
        exchange_rate_cdf_per_unit,
        business_unit_id,
        sale_items (
          product_id,
          quantity,
          unit_price,
          purchase_price,
          subtotal
        )
      `)
      .eq("site_id", selectedSite.id)
      .order("created_at", { ascending: false })
      .limit(100);

    if (salesError) throw salesError;

    const { data: allSiteSales, error: allSiteSalesError } = await supabase
      .from("sales")
      .select("id, reference, status, created_at, currency, exchange_rate_cdf_per_unit, business_unit_id, site_id, sale_items(product_id, quantity, unit_price, purchase_price, subtotal)")
      .in("site_id", (sites || []).map(site => site.id))
      .eq("status", "completed")
      .order("created_at", { ascending: false })
      .limit(1000);
    if (allSiteSalesError) throw allSiteSalesError;

    const { data: reportUnits, error: reportUnitsError } = await supabase
      .from("business_units")
      .select("id, name")
      .eq("organization_id", membership.organization_id);
    if (reportUnitsError) throw reportUnitsError;

    // Chargement des modules Stock, Trésorerie et Réquisitions.
    // Les politiques RLS Supabase restent la frontière d'accès aux données.
    const moduleTables = [
      ["cashRegisters", "cash_registers"],
      ["cashTransactions", "cash_transactions"],
      ["purchaseRequests", "purchase_requests"],
      ["requestItems", "purchase_request_items"],
      ["requestApprovals", "purchase_request_approvals"],
      ["purchaseOrders", "purchase_orders"],
      ["purchaseOrderItems", "purchase_order_items"],
      ["purchaseReceipts", "purchase_receipts"],
      ["receiptItems", "purchase_receipt_items"],
      ["supplierDebts", "supplier_debts"],
      ["supplierPayments", "supplier_payments"]
    ];
    const moduleResults = await Promise.all(moduleTables.map(async ([key, table]) => {
      const result = await supabase.from(table).select("*").limit(100);
      return { key, table, data: result.data || [], error: result.error };
    }));
    moduleData = { ...moduleData, errors: [] };
    for (const result of moduleResults) {
      moduleData[result.key] = result.data;
      if (result.error) {
        moduleData.errors.push(result.table + " : " + result.error.message);
      }
    }

    // Comptabilité SYSCOHADA : plan commun, journaux/exercices/écritures par filiale.
    const accountingQueries = await Promise.all([
      supabase.from("accounting_accounts").select("id, account_number, account_name, account_class, parent_account_id, is_detail, is_active").eq("organization_id", membership.organization_id).eq("is_active", true).order("account_number", { ascending: true }),
      supabase.from("accounting_journals").select("id, code, name, journal_type, business_unit_id").eq("organization_id", membership.organization_id).eq("business_unit_id", selectedBusinessUnitId).order("code", { ascending: true }),
      supabase.from("accounting_fiscal_years").select("id, name, start_date, end_date, status, business_unit_id").eq("organization_id", membership.organization_id).eq("business_unit_id", selectedBusinessUnitId).order("start_date", { ascending: false })
    ]);
    ["accounts", "journals", "fiscalYears"].forEach((key, index) => {
      const result = accountingQueries[index];
      moduleData[key] = result.data || [];
      if (result.error) moduleData.errors.push(key + " : " + result.error.message);
    });

    // Pagination des écritures validées pour éviter une balance tronquée.
    const fetchedEntries = [];
    let accountingOffset = 0;
    while (true) {
      const page = await supabase.from("accounting_entries")
        .select("id, fiscal_year_id, journal_id, entry_number, entry_date, description, reference, status, business_unit_id")
        .eq("organization_id", membership.organization_id)
        .eq("business_unit_id", selectedBusinessUnitId)
        .eq("status", "posted")
        .order("entry_date", { ascending: true })
        .order("entry_number", { ascending: true })
        .range(accountingOffset, accountingOffset + 499);
      if (page.error) { moduleData.errors.push("entries : " + page.error.message); break; }
      fetchedEntries.push(...(page.data || []));
      if (!page.data || page.data.length < 500) break;
      accountingOffset += 500;
    }
    moduleData.accountingEntries = fetchedEntries;

    const fetchedLines = [];
    const entryIds = fetchedEntries.map(entry => entry.id);
    for (let i = 0; i < entryIds.length; i += 200) {
      const page = await supabase.from("accounting_entry_lines")
        .select("id, entry_id, account_id, description, debit, credit, organization_id")
        .eq("organization_id", membership.organization_id)
        .in("entry_id", entryIds.slice(i, i + 200));
      if (page.error) { moduleData.errors.push("entry_lines : " + page.error.message); continue; }
      fetchedLines.push(...(page.data || []));
    }
    moduleData.accountingLines = fetchedLines;
    if (!selectedFiscalYearId || !moduleData.fiscalYears.some(year => year.id === selectedFiscalYearId)) {
      selectedFiscalYearId = moduleData.fiscalYears.find(year => year.status === "open")?.id || moduleData.fiscalYears[0]?.id || "";
    }

    const remoteProducts = (products || []).map(product => {
      const siteStock = (product.site_stock || []).find(
        stock => stock.site_id === selectedSite.id
      );

      return {
        id: product.id,
        name: product.name,
        purchasePrice: Number(product.purchase_price || 0),
        salePrice: Number(product.selling_price || 0),
        currency: product.currency || "USD",
        stock: Number(siteStock?.quantity || 0),
        minStock: 5,
        remote: true
      };
    });

    const productNames = new Map(
      remoteProducts.map(product => [product.id, product.name])
    );

    const unitNames = new Map(
      (reportUnits || []).map(unit => [unit.id, unit.name])
    );
    const siteNames = new Map((sites || []).map(site => [site.id, site.name]));
    consolidatedSales = (allSiteSales || []).flatMap(sale =>
      (sale.sale_items || []).map((item, index) => ({
        id: sale.id + "-" + index,
        remoteSaleId: sale.id,
        reference: sale.reference,
        productId: item.product_id,
        productName: productNames.get(item.product_id) || "Article",
        quantity: Number(item.quantity || 0),
        unitPrice: Number(item.unit_price || 0),
        purchasePrice: Number(item.purchase_price || 0),
        total: Number(item.subtotal || 0),
        currency: sale.currency || "USD",
        exchangeRateCdfPerUnit: Number(sale.exchange_rate_cdf_per_unit) || null,
        businessUnitId: sale.business_unit_id,
        businessUnitName: unitNames.get(sale.business_unit_id) || "Filiale",
        site: siteNames.get(sale.site_id) || "Site",
        date: sale.created_at,
        remote: true
      }))
    );

    const remoteSales = (sales || [])
      .filter(sale => sale.status === "completed")
      .flatMap(sale =>
        (sale.sale_items || []).map((item, index) => ({
          id: sale.id + "-" + index,
          remoteSaleId: sale.id,
          reference: sale.reference,
          productId: item.product_id,
          productName: productNames.get(item.product_id) || "Article",
          quantity: Number(item.quantity || 0),
          unitPrice: Number(item.unit_price || 0),
          purchasePrice: Number(item.purchase_price || 0),
          total: Number(item.subtotal || 0),
          currency: sale.currency || "USD",
          exchangeRateCdfPerUnit:
            Number(sale.exchange_rate_cdf_per_unit) || null,
          businessUnitId: sale.business_unit_id,
          businessUnitName:
            unitNames.get(sale.business_unit_id) || "Filiale",
          date: sale.created_at,
          site: selectedSite.name,
          notes: sale.notes || "",
          remote: true
        }))
      );

    const localProducts = state.products.filter(
      product => !product.remote
    );

    const localSales = state.sales.filter(
      sale => !sale.remote
    );

    state.products = [...remoteProducts, ...localProducts];
    state.sales = [...remoteSales, ...localSales];
    state.siteName = selectedSite.name;

    remoteContext = {
      organizationId: membership.organization_id,
      role: membership.role,
      siteId: selectedSite.id,
      siteName: selectedSite.name,
      sites: sites || [],
      businessUnits,
      products: products || [],
      sales: sales || []
    };

    persist();
    const chatResult = await supabase.from("team_messages")
      .select("id, client_message_id, organization_id, sender_id, sender_name, message, created_at")
      .eq("organization_id", membership.organization_id)
      .order("created_at", { ascending: true }).limit(150);
    if (chatResult.error) teamChatError = chatResult.error.message;
    else { teamMessages = chatResult.data || []; teamChatError = ""; }
    if (teamChatChannel) { await supabase.removeChannel(teamChatChannel); teamChatChannel = null; }
    teamChatChannel = supabase.channel("team-messages-" + membership.organization_id)
      .on("postgres_changes", { event: "*", schema: "public", table: "team_messages", filter: "organization_id=eq." + membership.organization_id }, payload => {
        if (payload.eventType === "INSERT" && !teamMessages.some(row => row.id === payload.new.id || (payload.new.client_message_id && row.client_message_id === payload.new.client_message_id))) {
          teamMessages.push(payload.new);
          teamMessages.sort((a,b) => new Date(a.created_at) - new Date(b.created_at));
          saveOfflineSnapshot();
          if (activePage === "team-chat") render();
        }
      }).subscribe();

    remoteStatus =
      "Connecté et synchronisé à Supabase — " + selectedSite.name;
    saveOfflineSnapshot();
    await flushTeamChatOutbox();
  } catch (error) {
    remoteStatus = remoteContext
      ? "Hors connexion — dernière copie locale disponible. Opérations serveur suspendues."
      : "Connexion distante indisponible — mode local. " + error.message;
    console.error(error);
  }

  render();
}

function currencyOptions(selected) {
  return SUPPORTED_CURRENCIES.map(currency =>
    `<option value="${currency}"
      ${selected === currency ? "selected" : ""}>
      ${currency} — ${currencyName(currency)}
    </option>`
  ).join("");
}

function businessUnitOptions(selected) {
  return (remoteContext?.businessUnits || []).map(unit =>
    `<option value="${safe(unit.id)}"
      ${selected === unit.id ? "selected" : ""}>
      ${safe(unit.name)}
    </option>`
  ).join("");
}

function header() {
  return `
    <header>
      <div class="brand-heading"><div><h1>REHOBOTH GROUP</h1><p>BUSINESS CONTROL</p></div><img class="brand-mark" src="./rehoboth-logo.svg?v=20261231-22" alt="REHOBOTH GROUP"></div>
      <small>${safe(state.siteName)}</small>
      ${remoteContext?.businessUnits?.length ? `<div class="sector-switcher"><label for="active-sector">Secteur actif</label><select id="active-sector">${businessUnitOptions(selectedBusinessUnitId)}</select></div>` : ""}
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
        ["administration", "Administration"],
        ["products", "Articles"],
        ["stock", "Stock"],
        ["treasury", "Trésorerie"],
        ["requisitions", "Réquisitions"],
        ["team-chat", "Chat équipe"],
        ["accounting", "Comptabilité"],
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
    (sum, product) => sum + Number(product.stock || 0), 0
  );

  const lowStock = state.products.filter(
    product => Number(product.stock) <= Number(product.minStock)
  );

  const revenueByCurrency = {};

  state.sales.forEach(sale => {
    const currency = sale.currency || "USD";
    revenueByCurrency[currency] =
      (revenueByCurrency[currency] || 0) + Number(sale.total || 0);
  });

  return `
    <section class="welcome-panel">
      <div class="welcome-brand">REHOBOTH GROUP</div>
      <p class="welcome-kicker">BUSINESS CONTROL</p>
      <h2>Bienvenue dans votre espace de gestion et de pilotage.</h2>
      <p class="welcome-vision">Notre vision : transformer les ressources locales en solutions mondiales et bâtir un groupe africain durable, innovant et intégré.</p>
      <div class="welcome-values">
        <span>DISCIPLINE</span><span>VISION</span><span>INTÉGRITÉ</span>
      </div>
      <p class="welcome-note">Ensemble, organisons aujourd’hui les performances et les ambitions de demain.</p>
    </section>

    <section>
      <h2>Tableau de bord</h2>
      <p><b>Site :</b> ${safe(state.siteName)}</p>
      <p><b>Devise de référence :</b> CDF</p>
      <p><b>État du serveur :</b> ${safe(remoteStatus)}</p>

      ${remoteContext ? `
        <p><b>Organisation :</b> REHOBOTH GROUP</p>
        <p><b>Votre rôle :</b> ${safe(remoteContext.role)}</p>
        <p><b>Filiales associées :</b> ${remoteContext.businessUnits.length}</p>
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
        ? lowStock.map(product => `
          <p style="color:#c0392b">
            ⚠ ${safe(product.name)} : ${product.stock} restant(s)
          </p>
        `).join("")
        : "<p>Aucune alerte de stock.</p>"
      }
    </section>

    <section>
      <h2>Dernières ventes</h2>
      ${state.sales.slice(0, 5).map(sale => `
        <p>
          ${safe(sale.productName)} —
          ${sale.quantity} unité(s) —
          ${money(sale.total, sale.currency || "USD")}
        </p>
      `).join("") || "<p>Aucune vente enregistrée.</p>"}
    </section>
  `;
}

function productsPage() {
  return `
    <section>
      <h2>Enregistrer un article</h2>

      <p>Les nouveaux articles créés ici restent locaux.
      Leur création dans Supabase sera intégrée dans une prochaine étape.</p>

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

      ${state.products.map(product => {
        const currency = product.currency || "USD";
        return `
          <div style="border-bottom:1px solid #ddd;padding:12px 0">
            <b>${safe(product.name)}</b>
            <p>Stock : ${product.stock}</p>
            <p>Devise : ${currency}</p>
            <p>Prix d'achat : ${money(product.purchasePrice, currency)}</p>
            <p>Prix de vente : ${money(product.salePrice, currency)}</p>
            <p>Marge unitaire :
              ${money(product.salePrice - product.purchasePrice, currency)}
            </p>
            ${product.remote
              ? "<small>Article synchronisé avec Supabase</small>"
              : "<small>Article local non synchronisé</small>"
            }
            <button data-delete-product="${safe(product.id)}"
              style="background:#c0392b">
              Supprimer
            </button>
          </div>
        `;
      }).join("") || "<p>Aucun article enregistré.</p>"}
    </section>
  `;
}

function stockPage() {
  const remoteProducts = state.products.filter(product => product.remote);
  const localProducts = state.products.filter(product => !product.remote);

  const totalStock = remoteProducts.reduce(
    (sum, product) => sum + Number(product.stock || 0), 0
  );

  const lowStock = remoteProducts.filter(
    product => product.stock <= product.minStock
  );

  return `
    <section>
      <h2>Gestion du stock</h2>
      <p><b>Site :</b> ${safe(state.siteName)}</p>
      <p><b>Articles synchronisés :</b> ${remoteProducts.length}</p>
      <p><b>Quantité totale disponible :</b> ${totalStock}</p>
      <p><b>Articles en alerte :</b> ${lowStock.length}</p>
    </section>

    <section>
      <h2>Enregistrer un mouvement de stock</h2>
      ${remoteContext ? `
      <form id="stock-movement-form">
        <label>Article</label>
        <select name="productId" required><option value="">Choisir un article</option>
          ${remoteProducts.map(p => `<option value="${safe(p.id)}">${safe(p.name)} — ${p.stock} disponible(s)</option>`).join("")}
        </select>
        <label>Type de mouvement</label>
        <select name="movementType" required>
          <option value="entry">Entrée / approvisionnement</option>
          <option value="exit">Sortie / prélèvement</option>
          <option value="return">Retour</option>
        </select>
        <label>Quantité</label><input name="quantity" type="number" min="0.001" step="any" required>
        <label>Unité de mesure</label>
        <select name="unitId">
          <option value="">Unité par défaut de l'article</option>
          ${measurementUnits.map(unit => `<option value="${safe(unit.id)}">${safe(unit.name)} — ${safe(unit.symbol || unit.code)} (${safe(unit.dimension)})</option>`).join("")}
        </select>
        <label>Motif / référence</label><input name="notes" maxlength="500">
        <p class="offline-note" data-online-only>Une connexion Internet est requise pour valider ce mouvement sur le serveur.</p>
        <button type="submit" ${!navigator.onLine || !supabase || !authSession || !remoteContext ? "disabled" : ""}>Enregistrer le mouvement</button>
      </form>` : "<p>Connexion Supabase requise.</p>"}
    </section>

    <section>
      <h2>Stock par article</h2>
      ${remoteProducts.map(product => `
        <div style="border-bottom:1px solid #ddd;padding:12px 0">
          <b>${safe(product.name)}</b>
          <p>Quantité disponible : <b>${product.stock}</b></p>
          <p>Prix d'achat : ${money(product.purchasePrice, product.currency)}</p>
          <p>Prix de vente : ${money(product.salePrice, product.currency)}</p>
          <p>Marge unitaire :
            ${money(product.salePrice - product.purchasePrice, product.currency)}
          </p>
          <p>
            État :
            ${product.stock <= product.minStock
              ? '<span style="color:#c0392b">Stock faible</span>'
              : '<span style="color:green">Stock disponible</span>'}
          </p>
        </div>
      `).join("") || "<p>Aucun article synchronisé.</p>"}
    </section>

    <section>
      <h2>Articles locaux non synchronisés</h2>
      ${localProducts.map(product => `
        <p>${safe(product.name)} : ${product.stock} unité(s)</p>
      `).join("") || "<p>Aucun article local.</p>"}
    </section>

    <section>
      <h2>Alertes de stock</h2>
      ${lowStock.map(product => `
        <p style="color:#c0392b">
          ⚠ ${safe(product.name)} — ${product.stock} restant(s)
        </p>
      `).join("") || "<p>Aucune alerte.</p>"}
    </section>
  `;
}

function salesPage() {
  const remoteProducts = state.products.filter(
    product => product.remote && Number(product.stock) > 0
  );

  return `
    <section>
      <h2>Enregistrer une vente</h2>

      ${!remoteContext
        ? "<p>Connectez-vous à Supabase pour enregistrer une vente.</p>"
        : ""
      }

      <form id="sale-form">
        <label>Filiale concernée</label>
        <select name="businessUnitId" required>
          <option value="">Sélectionner une filiale</option>
          ${businessUnitOptions(selectedBusinessUnitId)}
        </select>

        <label>Site de vente</label>
        <input value="${safe(remoteContext?.siteName || state.siteName)}"
          disabled>

        <label>Choisir un article synchronisé</label>
        <select name="productId" required>
          <option value="">Sélectionner un article</option>
          ${remoteProducts.map(product => `
            <option value="${safe(product.id)}">
              ${safe(product.name)} — ${product.stock} en stock —
              ${money(product.salePrice, product.currency || "USD")}
            </option>
          `).join("")}
        </select>

        <label>Quantité vendue</label>
        <input name="quantity" type="number" min="1"
          step="1" required>

        <label>Article supplémentaire 2 (facultatif)</label>
        <select name="productId2"><option value="">Aucun</option>
          ${remoteProducts.map(product => `<option value="${safe(product.id)}">${safe(product.name)} — ${product.stock} en stock — ${money(product.salePrice, product.currency || "USD")}</option>`).join("")}
        </select>
        <label>Quantité</label><input name="quantity2" type="number" min="1" step="1">
        <label>Article supplémentaire 3 (facultatif)</label>
        <select name="productId3"><option value="">Aucun</option>
          ${remoteProducts.map(product => `<option value="${safe(product.id)}">${safe(product.name)} — ${product.stock} en stock — ${money(product.salePrice, product.currency || "USD")}</option>`).join("")}
        </select>
        <label>Quantité</label><input name="quantity3" type="number" min="1" step="1">
        <label>Article supplémentaire 4 (facultatif)</label>
        <select name="productId4"><option value="">Aucun</option>
          ${remoteProducts.map(product => `<option value="${safe(product.id)}">${safe(product.name)} — ${product.stock} en stock — ${money(product.salePrice, product.currency || "USD")}</option>`).join("")}
        </select>
        <label>Quantité</label><input name="quantity4" type="number" min="1" step="1">
        <label>Nom du client (facultatif)</label>
        <input name="customerName" maxlength="120" placeholder="Nom du client">
        <label>Téléphone du client (facultatif)</label>
        <input name="customerPhone" type="tel" maxlength="40" placeholder="+243…">
        <label>Mode de paiement</label>
        <select name="paymentMethod" required><option value="cash">Espèces</option><option value="mpesa">M-Pesa</option><option value="airtel_money">Airtel Money</option><option value="orange_money">Orange Money</option><option value="bank">Banque / virement</option><option value="other">Autre</option></select>
        <label>Référence de paiement (facultatif)</label><input name="paymentReference" maxlength="120" placeholder="ID transaction / référence">
        <label><input type="checkbox" name="paymentReceived" value="yes" required style="width:auto"> Je confirme avoir effectivement reçu ou vérifié le paiement.</label>
        <p class="offline-note">Cette confirmation enregistre une déclaration d'encaissement. Elle ne déclenche pas elle-même un transfert M-Pesa ou bancaire.</p>
        <button type="submit" ${saleInProgress || !navigator.onLine || !supabase || !authSession || !remoteContext ? "disabled" : ""}>
          Confirmer la vente
        </button>
      </form>
    </section>

    <section>
      <h2>Historique des ventes</h2>
      ${state.sales.slice().sort(
        (a, b) => new Date(b.date) - new Date(a.date)
      ).map(sale => {
        const currency = sale.currency || "USD";
        return `
          <div style="border-bottom:1px solid #ddd;padding:12px 0">
            <b>${safe(sale.productName)}</b>
            <p>Référence : ${safe(sale.reference || "")}</p>
            <p>Filiale : ${safe(sale.businessUnitName || "Non précisée")}</p>
            <p>Quantité : ${sale.quantity}</p>
            <p>Total : ${money(sale.total, currency)}</p>
            <p>Devise : ${currency}</p>
            <small>${safe(sale.date)}</small>
            <p><button type="button" class="secondary-btn" data-invoice-id="${safe(sale.remoteSaleId || sale.id)}">Facture commerciale · Imprimer / PDF</button></p>
          </div>
        `;
      }).join("") || "<p>Aucune vente enregistrée.</p>"}
    </section>
  `;
}

function reportsPage() {
  const reportRows = consolidatedSales.length ? consolidatedSales : state.sales;
  const totals = {};
  const salesByUnit = {};
  let consolidatedCDF = 0;
  let estimatedConversions = 0;
  let totalProfitCDF = 0;
  const dailyRows = reportRows.filter(sale => {
    const date = new Date(sale.date);
    const key = date.getFullYear() + "-" + String(date.getMonth()+1).padStart(2,"0") + "-" + String(date.getDate()).padStart(2,"0");
    return key === reportDateFilter;
  });
  const dailyTotals = {};
  const dailyBySite = {};
  dailyRows.forEach(sale => {
    const c = sale.currency || "USD";
    const amount = Number(sale.total || 0);
    dailyTotals[c] = (dailyTotals[c] || 0) + amount;
    const site = sale.site || remoteContext?.siteName || state.siteName;
    if (!dailyBySite[site]) dailyBySite[site] = { count: 0, totals: {} };
    dailyBySite[site].count++;
    dailyBySite[site].totals[c] = (dailyBySite[site].totals[c] || 0) + amount;
  });
  reportRows.forEach(sale => {
    const currency = sale.currency || "USD";
    const amount = Number(sale.total || 0);
    totals[currency] = (totals[currency] || 0) + amount;
    const conversion = toCDF(amount, currency, sale.exchangeRateCdfPerUnit);
    consolidatedCDF += conversion.value;
    if (conversion.estimated && currency !== "CDF") estimatedConversions++;
    const profit = (Number(sale.unitPrice || 0) - Number(sale.purchasePrice || 0)) * Number(sale.quantity || 0);
    totalProfitCDF += toCDF(profit, currency, sale.exchangeRateCdfPerUnit).value;
    const unit = sale.businessUnitName || "Filiale non précisée";
    const site = sale.site || remoteContext?.siteName || state.siteName;
    const key = unit + " — " + site;
    salesByUnit[key] ||= {};
    salesByUnit[key][currency] = (salesByUnit[key][currency] || 0) + amount;
  });
  return `
    <section>
      <h2>Rapports quotidiens et consolidés</h2>
      <label for="report-date">Date du relevé quotidien</label>
      <input id="report-date" type="date" value="${safe(reportDateFilter)}">
      <p><b>Sites actifs accessibles :</b> ${remoteContext?.sites?.length || 1}</p><p><b>Ventes consolidées chargées :</b> ${reportRows.length}</p>
      <p><b>Transactions du jour :</b> ${dailyRows.length}</p>
      ${Object.entries(dailyTotals).map(([currency, amount]) => `<p>Ventes du jour — ${currency} : <b>${money(amount, currency)}</b></p>`).join("") || "<p>Aucune vente pour cette date.</p>"}
    </section>
    <section><h2>Relevé quotidien par site</h2>
      ${Object.entries(dailyBySite).map(([site, data]) => "<div class=\"record-row\"><b>" + safe(site) + "</b><p>Transactions : " + data.count + "</p>" + Object.entries(data.totals).map(([currency, amount]) => "<p>" + currency + " : " + money(amount, currency) + "</p>").join("") + "</div>").join("") || "<p>Aucune vente pour cette date.</p>"}
    </section>
    <section><h2>Rapport commercial par devise</h2>
      ${Object.entries(totals).map(([currency, amount]) => `<p>${currency} : <b>${money(amount, currency)}</b></p>`).join("") || "<p>Aucune transaction.</p>"}
    </section>
    <section><h2>Rapport consolidé en CDF</h2>
      <p>Chiffre d’affaires converti : <b>${money(consolidatedCDF, "CDF")}</b></p>
      <p>Marge brute estimée : <b>${money(totalProfitCDF, "CDF")}</b></p>
      <p>Nombre de transactions : ${reportRows.length}</p>
      <p>Conversions estimatives faute de taux historique : ${estimatedConversions}</p>
      <small>Les conversions anciennes sans taux enregistré sont indicatives.</small>
    </section>
    <section><h2>Chiffre d’affaires par filiale</h2>
      ${Object.entries(salesByUnit).map(([unit, currencies]) => `<div class="record-row"><b>${safe(unit)}</b>${Object.entries(currencies).map(([currency, amount]) => `<p>${currency} : ${money(amount, currency)}</p>`).join("")}</div>`).join("") || "<p>Aucune vente.</p>"}
    </section>
    <section><h2>État du stock</h2>
      ${state.products.map(product => `<p>${safe(product.name)} : ${product.stock} unité(s) — ${money(product.salePrice, product.currency || "USD")}</p>`).join("") || "<p>Aucun stock disponible.</p>"}
    </section>
  `;
}
function moduleValue(row, keys, fallback = "—") {
  for (const key of keys) {
    if (row && row[key] !== undefined && row[key] !== null && row[key] !== "") {
      return row[key];
    }
  }
  return fallback;
}

function moduleDate(value) {
  if (!value || value === "—") return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? safe(value) : date.toLocaleString("fr-FR");
}

function treasuryPage() {
  const registers = moduleData.cashRegisters || [];
  const transactions = moduleData.cashTransactions || [];
  const incoming = transactions.filter(row =>
    ["in", "income", "credit", "entry", "deposit", "encaissement"].includes(
      String(moduleValue(row, ["transaction_type", "type", "direction"], "")).toLowerCase()
    )
  );
  const outgoing = transactions.filter(row =>
    ["out", "expense", "debit", "exit", "withdrawal", "decaissement"].includes(
      String(moduleValue(row, ["transaction_type", "type", "direction"], "")).toLowerCase()
    )
  );
  const errors = (moduleData.errors || []).filter(message =>
    message.startsWith("cash_registers") || message.startsWith("cash_transactions")
  );

  return `
    <section>
      <h2>Trésorerie — Caisse</h2>
      <p>Suivi des caisses et des mouvements financiers du site actif.</p>
      <div class="module-stats">
        <article><small>Caisses accessibles</small><h3>${registers.length}</h3></article>
        <article><small>Mouvements chargés</small><h3>${transactions.length}</h3></article>
        <article><small>Entrées identifiées</small><h3>${incoming.length}</h3></article>
        <article><small>Sorties identifiées</small><h3>${outgoing.length}</h3></article>
      </div>
      <p><b>Site :</b> ${safe(remoteContext?.siteName || state.siteName)}</p>
      ${!remoteContext ? "<p class='error-text'>Connexion Supabase nécessaire pour consulter la trésorerie.</p>" : ""}
      ${errors.map(message => `<p class="error-text">${safe(message)}</p>`).join("")}
    </section>
    <section>
      <h2>Caisses disponibles</h2>
      ${registers.map(row => `
        <div class="record-row">
          <b>${safe(moduleValue(row, ["name", "register_name", "label", "code"], "Caisse"))}</b>
          <p>Devise : ${safe(moduleValue(row, ["currency", "currency_code"]))}</p>
          <p>Solde : <b>${safe(moduleValue(row, ["current_balance", "balance", "opening_balance", "initial_balance"]))}</b></p>
          <p>État : ${safe(moduleValue(row, ["status", "active", "is_active"]))}</p>
        </div>
      `).join("") || "<p>Aucune caisse accessible ou aucune caisse enregistrée.</p>"}
    </section>
    <section>
      <h2>Journal des mouvements de caisse</h2>
      ${transactions.slice().sort((a,b) =>
        new Date(moduleValue(b, ["created_at", "transaction_date", "date"], 0)) -
        new Date(moduleValue(a, ["created_at", "transaction_date", "date"], 0))
      ).map(row => `
        <div class="record-row">
          <b>${safe(moduleValue(row, ["reference", "transaction_number", "code"], "Mouvement"))}</b>
          <p>Type : ${safe(moduleValue(row, ["transaction_type", "type", "direction"]))}</p>
          <p>Montant : <b>${safe(moduleValue(row, ["amount", "total_amount", "value"]))} ${safe(moduleValue(row, ["currency", "currency_code"], ""))}</b></p>
          <p>Motif : ${safe(moduleValue(row, ["description", "notes", "reason", "label"]))}</p>
          <small>${moduleDate(moduleValue(row, ["created_at", "transaction_date", "date"], ""))}</small>
        </div>
      `).join("") || "<p>Aucun mouvement de caisse accessible.</p>"}
    </section>
    <section>
      <h2>Contrôle et traçabilité</h2>
      <p>Les données affichées proviennent directement des tables <b>cash_registers</b> et <b>cash_transactions</b>, selon les autorisations Supabase du compte connecté.</p>
      <p>Aucune opération financière n'est créée ou modifiée par cette vue de consultation.</p>
    </section>
  `;
}

function requisitionsPage() {
  const requests = moduleData.purchaseRequests || [];
  const approvals = moduleData.requestApprovals || [];
  const orders = moduleData.purchaseOrders || [];
  const receipts = moduleData.purchaseReceipts || [];
  const debts = moduleData.supplierDebts || [];
  const payments = moduleData.supplierPayments || [];
  const errors = (moduleData.errors || []).filter(message =>
    /purchase_|supplier_/.test(message)
  );

  return `
    <section>
      <h2>Réquisitions et approvisionnements</h2>
      <p>Suivi du cycle de demande interne, validation, commande fournisseur, réception et paiement.</p>
      <p><b>Site actif :</b> ${safe(remoteContext?.siteName || state.siteName)}</p>
      <div class="module-stats">
        <article><small>Demandes</small><h3>${requests.length}</h3></article>
        <article><small>Approbations</small><h3>${approvals.length}</h3></article>
        <article><small>Commandes</small><h3>${orders.length}</h3></article>
        <article><small>Réceptions</small><h3>${receipts.length}</h3></article>
      </div>
      ${!remoteContext ? "<p class='error-text'>Connexion Supabase nécessaire pour consulter les réquisitions.</p>" : ""}
      ${errors.map(message => `<p class="error-text">${safe(message)}</p>`).join("")}
    </section>
    <section>
      <h2>Demandes de réquisition</h2>
      ${requests.slice().sort((a,b) =>
        new Date(moduleValue(b, ["created_at", "requested_at", "request_date"], 0)) -
        new Date(moduleValue(a, ["created_at", "requested_at", "request_date"], 0))
      ).map(row => {
        const requestId = moduleValue(row, ["id"], "");
        const relatedItems = (moduleData.requestItems || []).filter(item =>
          moduleValue(item, ["request_id", "purchase_request_id"], "") === requestId
        );
        return `
          <div class="record-row">
            <b>${safe(moduleValue(row, ["request_number", "reference", "code"], "Réquisition"))}</b>
            <p>Objet : ${safe(moduleValue(row, ["title", "purpose", "description", "notes"]))}</p>
            <p>Statut : <b>${safe(moduleValue(row, ["status", "state"]))}</b> · Priorité : ${safe(moduleValue(row, ["priority", "urgency"]))}</p>
            <p>Articles associés : ${relatedItems.length || "Détails non accessibles"}</p>
            <small>${moduleDate(moduleValue(row, ["created_at", "requested_at", "request_date"], ""))}</small>
          </div>
        `;
      }).join("") || "<p>Aucune réquisition accessible ou aucune demande enregistrée.</p>"}
    </section>
    <section>
      <h2>Approbations et décisions</h2>
      ${approvals.map(row => `
        <div class="record-row">
          <b>Demande : ${safe(moduleValue(row, ["request_id", "purchase_request_id"]))}</b>
          <p>Décision : ${safe(moduleValue(row, ["status", "decision", "approval_status"]))}</p>
          <p>Commentaire : ${safe(moduleValue(row, ["comments", "notes", "reason"]))}</p>
          <small>${moduleDate(moduleValue(row, ["created_at", "approved_at"], ""))}</small>
        </div>
      `).join("") || "<p>Aucune décision accessible.</p>"}
    </section>
    <section>
      <h2>Commandes et réceptions fournisseurs</h2>
      <p><b>Commandes :</b> ${orders.length} · <b>Réceptions :</b> ${receipts.length}</p>
      ${orders.map(row => `
        <div class="record-row">
          <b>${safe(moduleValue(row, ["order_number", "reference", "code"], "Commande fournisseur"))}</b>
          <p>Statut : ${safe(moduleValue(row, ["status", "state"]))}</p>
          <p>Montant : ${safe(moduleValue(row, ["total_amount", "total", "amount"]))} ${safe(moduleValue(row, ["currency", "currency_code"], ""))}</p>
        </div>
      `).join("") || "<p>Aucune commande accessible.</p>"}
      ${receipts.map(row => `
        <div class="record-row">
          <b>${safe(moduleValue(row, ["receipt_number", "reference", "code"], "Réception fournisseur"))}</b>
          <p>Statut : ${safe(moduleValue(row, ["status", "state"]))}</p>
          <small>${moduleDate(moduleValue(row, ["created_at", "received_at"], ""))}</small>
        </div>
      `).join("")}
    </section>
    <section>
      <h2>Dettes et paiements fournisseurs</h2>
      <p>Dettes fournisseurs accessibles : <b>${debts.length}</b></p>
      <p>Paiements fournisseurs accessibles : <b>${payments.length}</b></p>
      <p>Les opérations de paiement restent soumises aux validations et règles de sécurité configurées dans Supabase.</p>
    </section>
    <section>
      <h2>Tables connectées</h2>
      <p>purchase_requests · purchase_request_items · purchase_request_approvals · purchase_orders · purchase_order_items · purchase_receipts · purchase_receipt_items · supplier_debts · supplier_payments</p>
    </section>
  `;
}


async function loadTeamMessages() {
  if (!supabase || !authSession || !remoteContext?.organizationId) return;
  const { data, error } = await supabase.from("team_messages")
    .select("id, client_message_id, organization_id, sender_id, sender_name, message, created_at")
    .eq("organization_id", remoteContext.organizationId)
    .order("created_at", { ascending: true })
    .limit(150);
  if (error) {
    // Garder la dernière copie locale : une panne réseau ne doit pas vider le chat affiché.
    teamChatError = error.message;
  } else {
    teamChatError = "";
    teamMessages = data || [];
    saveOfflineSnapshot();
  }
  render();
}

function teamChatPage() {
  const ownId = authSession?.user?.id;
  const chatReady = !!(remoteContext?.organizationId && (authSession?.user?.id || offlineChatIdentity?.userId));
  const pending = getChatOutbox().filter(item => item.organization_id === remoteContext?.organizationId);
  const visibleMessages = teamMessages.concat(pending.filter(item => !teamMessages.some(row => row.client_message_id === item.client_message_id)));
  return `
    <section>
      <h2>Chat instantané — REHOBOTH GROUP</h2>
      <p>Espace commun de communication entre les administrateurs et les responsables de toutes les unités.</p>
      <p><b>Organisation :</b> REHOBOTH GROUP · <b>Messages :</b> ${visibleMessages.length} · <b>En attente :</b> ${pending.length}</p>
      ${teamChatError ? "<p class='error-text'>Chat indisponible : " + safe(teamChatError) + ". Vérifiez la migration Supabase du chat.</p>" : ""}
    </section>
    <section class="team-chat-panel">
      <div class="team-chat-messages" id="team-chat-messages">
        ${visibleMessages.map(row => `
          <article class="team-chat-message ${row.sender_id === ownId ? "mine" : ""}">
            <b>${safe(row.sender_name || "Utilisateur")}</b>
            <p>${safe(row.message)}</p>
            <small>${row.local_status === "pending" ? "En attente d'envoi — conservé sur cet appareil" : moduleDate(row.created_at)}</small>
          </article>
        `).join("") || "<p>Aucun message pour le moment. Lancez la conversation !</p>"}
      </div>
      <form id="team-chat-form">
        ${!navigator.onLine ? '<p class="offline-note">Hors connexion : vos messages sont enregistrés sur cet appareil et seront envoyés automatiquement au retour d’Internet.</p>' : ""}
        ${!chatReady ? '<p class="offline-note">Connectez-vous une première fois à REHOBOTH GROUP pour activer la messagerie.</p>' : ""}
        <label for="team-chat-input">Votre message</label>
        <textarea id="team-chat-input" name="message" maxlength="4000" rows="3" required placeholder="Écrire un message à l'équipe…" ${!chatReady ? "disabled" : ""}></textarea>
        <button type="submit" ${!chatReady ? "disabled" : ""}>${navigator.onLine ? "Envoyer le message" : "Enregistrer pour envoi automatique"}</button>
      </form>
    </section>
  `;
}

function dailyMotivationGate() {
  const daily = motivationForDate(new Date());
  return `
    <div class="motivation-gate" role="dialog" aria-modal="true" aria-labelledby="motivation-title">
      <section class="motivation-card">
        <p class="motivation-kicker">REHOBOTH GROUP · DISCIPLINE • VISION • INTÉGRITÉ</p>
        <h2 id="motivation-title">Votre inspiration du jour</h2>
        <p class="motivation-day">Message ${daily.day} / 365</p>
        <blockquote>${safe(daily.message)}</blockquote>
        <button type="button" id="motivation-enter">Entrer dans mon espace</button>
      </section>
    </div>
  `;
}

function accountingPage() {
  const accounts = moduleData.accounts || [];
  const journals = moduleData.journals || [];
  const years = moduleData.fiscalYears || [];
  const entries = (moduleData.accountingEntries || []).filter(e => e.fiscal_year_id === selectedFiscalYearId);
  const lines = moduleData.accountingLines || [];
  const accountMap = new Map(accounts.map(a => [a.id, a]));
  const journalMap = new Map(journals.map(j => [j.id, j]));
  const year = years.find(y => y.id === selectedFiscalYearId);
  const ids = new Set(entries.map(e => e.id));
  const yearLines = lines.filter(l => ids.has(l.entry_id));
  const totals = new Map();
  let totalDebit = 0, totalCredit = 0, unbalanced = 0;
  entries.forEach(e => {
    const ls = yearLines.filter(l => l.entry_id === e.id);
    const d = ls.reduce((s,l) => s + Number(l.debit || 0), 0);
    const c = ls.reduce((s,l) => s + Number(l.credit || 0), 0);
    totalDebit += d; totalCredit += c;
    if (Math.abs(d-c) > 0.0001) unbalanced++;
  });
  yearLines.forEach(l => {
    const a = accountMap.get(l.account_id);
    if (!a) return;
    const t = totals.get(a.id) || { account:a, debit:0, credit:0 };
    t.debit += Number(l.debit || 0); t.credit += Number(l.credit || 0);
    totals.set(a.id,t);
  });
  const fmt = v => money(Number(v || 0), "CDF");
  const rows = [...totals.values()].sort((a,b) => String(a.account.account_number).localeCompare(String(b.account.account_number), "fr", {numeric:true}));
  const trialDebit = rows.reduce((s,r) => s + Math.max(r.debit-r.credit,0),0);
  const trialCredit = rows.reduce((s,r) => s + Math.max(r.credit-r.debit,0),0);
  const classes = {};
  rows.forEach(r => {
    const cls = String(r.account.account_class || r.account.account_number || "").charAt(0);
    classes[cls] ||= {debit:0,credit:0};
    classes[cls].debit += r.debit; classes[cls].credit += r.credit;
  });
  const classRows = [1,2,3,4,5,6,7,8,9].map(n => {
    const v = classes[String(n)] || {debit:0,credit:0};
    return "<tr><td>Classe " + n + "</td><td>" + fmt(v.debit) + "</td><td>" + fmt(v.credit) + "</td><td>" + fmt(v.credit-v.debit) + "</td></tr>";
  }).join("");
  const journalRows = entries.map(e => {
    const ls = yearLines.filter(l => l.entry_id === e.id);
    const d = ls.reduce((s,l) => s + Number(l.debit || 0),0);
    const c = ls.reduce((s,l) => s + Number(l.credit || 0),0);
    const j = journalMap.get(e.journal_id);
    return "<tr><td>" + safe(moduleDate(e.entry_date)) + "</td><td>" + safe(j?.code || "—") + "</td><td>" + safe(e.entry_number || "—") + "</td><td>" + safe(e.reference || e.description || "—") + "</td><td>" + fmt(d) + "</td><td>" + fmt(c) + "</td><td>" + (Math.abs(d-c)<=0.0001 ? "Équilibrée" : "Écart") + "</td></tr>";
  }).join("");
  const ledgerRows = rows.map(r => {
    const bal = r.debit-r.credit;
    return "<tr><td>" + safe(r.account.account_number) + "</td><td>" + safe(r.account.account_name) + "</td><td>" + fmt(r.debit) + "</td><td>" + fmt(r.credit) + "</td><td>" + fmt(Math.max(bal,0)) + "</td><td>" + fmt(Math.max(-bal,0)) + "</td></tr>";
  }).join("");
  const entryMap = new Map(entries.map(e => [e.id, e]));
  const runningBalances = new Map();
  const ledgerDetailRows = yearLines.slice().sort((a,b) => {
    const ea = entryMap.get(a.entry_id), eb = entryMap.get(b.entry_id);
    return new Date(ea?.entry_date || 0) - new Date(eb?.entry_date || 0);
  }).map(line => {
    const account = accountMap.get(line.account_id);
    const entry = entryMap.get(line.entry_id);
    if (!account || !entry) return "";
    const journal = journalMap.get(entry.journal_id);
    const debit = Number(line.debit || 0), credit = Number(line.credit || 0);
    const balance = (runningBalances.get(account.id) || 0) + debit - credit;
    runningBalances.set(account.id, balance);
    return "<tr><td>" + safe(account.account_number) + "</td><td>" + safe(moduleDate(entry.entry_date)) + "</td><td>" + safe(journal?.code || "—") + "</td><td>" + safe(entry.entry_number || "—") + "</td><td>" + safe(line.description || entry.description || "—") + "</td><td>" + fmt(debit) + "</td><td>" + fmt(credit) + "</td><td>" + fmt(balance) + "</td></tr>";
  }).join("");
  const selectedErrors = (moduleData.errors || []).filter(m => /^(accounts|journals|fiscalYears|entries|entry_lines)/.test(m));
  const classNet = [1,2,3,4,5].reduce((s,n) => s + ((classes[String(n)]?.credit || 0)-(classes[String(n)]?.debit || 0)),0);
  const incomeNet = [6,7,8].reduce((s,n) => s + ((classes[String(n)]?.credit || 0)-(classes[String(n)]?.debit || 0)),0);
  return "<section><h2>Comptabilité générale — SYSCOHADA révisé</h2>" +
    "<p>Plan comptable commun REHOBOTH GROUP ; journaux, exercices et écritures par filiale.</p>" +
    "<p><b>Filiale :</b> " + safe(remoteContext?.businessUnits?.find(u => u.id === selectedBusinessUnitId)?.name || "Non déterminée") + "</p>" +
    (!remoteContext ? "<p class='error-text'>Connexion Supabase requise. Aucun état fictif n'est affiché.</p>" : "") +
    "<label for='accounting-fiscal-year'>Exercice comptable</label><select id='accounting-fiscal-year'><option value=''>Choisir un exercice</option>" +
    years.map(y => "<option value='" + safe(y.id) + "' " + (y.id===selectedFiscalYearId ? "selected" : "") + ">" + safe(y.name) + " (" + safe(y.start_date) + " — " + safe(y.end_date) + ") · " + safe(y.status) + "</option>").join("") +
    "</select>" + (year ? "<p><b>Statut :</b> " + safe(year.status) + " · <b>Période :</b> " + safe(year.start_date) + " au " + safe(year.end_date) + "</p>" : "") +
    "<div class='module-stats'><article><small>Écritures validées</small><h3>" + entries.length + "</h3></article><article><small>Lignes</small><h3>" + yearLines.length + "</h3></article><article><small>Total débit</small><h3>" + fmt(totalDebit) + "</h3></article><article><small>Total crédit</small><h3>" + fmt(totalCredit) + "</h3></article></div>" +
    "<p><b>Écritures non équilibrées :</b> " + unbalanced + "</p>" + selectedErrors.map(m => "<p class='error-text'>" + safe(m) + "</p>").join("") +
    (!years.length ? "<p>Aucun exercice accessible pour cette filiale.</p>" : "") +
    (years.length && !year ? "<p>Sélectionnez un exercice.</p>" : "") + "</section>" +
    (year ? "<section><h2>Journaux comptables</h2><p>Écritures au statut <b>posted</b> uniquement.</p><table><thead><tr><th>Date</th><th>Journal</th><th>N° pièce</th><th>Libellé / référence</th><th>Débit</th><th>Crédit</th><th>Contrôle</th></tr></thead><tbody>" + (journalRows || "<tr><td colspan='7'>Aucune écriture validée.</td></tr>") + "</tbody></table></section>" +
    "<section><h2>Grand livre général — détail des mouvements</h2><table><thead><tr><th>Compte</th><th>Date</th><th>Journal</th><th>N° pièce</th><th>Libellé</th><th>Débit</th><th>Crédit</th><th>Solde cumulé</th></tr></thead><tbody>" + (ledgerDetailRows || "<tr><td colspan='8'>Aucun mouvement.</td></tr>") + "</tbody></table></section>" +
    "<section><h2>Balance générale</h2><table><thead><tr><th>Compte</th><th>Intitulé</th><th>Débit</th><th>Crédit</th><th>Solde débiteur</th><th>Solde créditeur</th></tr></thead><tbody>" + (ledgerRows || "<tr><td colspan='6'>Aucune ligne.</td></tr>") + "</tbody><tfoot><tr><th colspan='2'>Totaux</th><th>" + fmt(totalDebit) + "</th><th>" + fmt(totalCredit) + "</th><th>" + fmt(trialDebit) + "</th><th>" + fmt(trialCredit) + "</th></tr></tfoot></table><p><b>Équilibre :</b> " + (Math.abs(totalDebit-totalCredit)<=0.0001 ? "Oui" : "Non — écart à analyser") + "</p></section>" +
    "<section><h2>États de synthèse — contrôle par classes</h2><p>Calculés sur les seules écritures validées. Les états normalisés complets nécessitent encore le paramétrage détaillé des rubriques SYSCOHADA.</p><table><thead><tr><th>Classe</th><th>Débit</th><th>Crédit</th><th>Solde net</th></tr></thead><tbody>" + classRows + "</tbody></table><p><b>Classes 1 à 5 — solde net :</b> " + fmt(classNet) + "</p><p><b>Classes 6 à 8 — solde net :</b> " + fmt(incomeNet) + "</p></section>" : "") +
    "<section><h2>Plan comptable et journaux</h2><p>Comptes actifs : <b>" + accounts.length + "</b> · Journaux : <b>" + journals.length + "</b> · Exercices : <b>" + years.length + "</b></p><p>Aucune écriture n'est créée, modifiée ou validée depuis ces états.</p></section>";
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
        ${SUPPORTED_CURRENCIES.filter(currency => currency !== "CDF").map(currency => `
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

function openPrintableDocument(title, bodyHtml) {
  const printWindow = window.open("", "_blank");
  if (!printWindow) { notify("Autorisez les fenêtres contextuelles pour créer le PDF."); return; }
  printWindow.document.open();
  printWindow.document.write("<!doctype html><html lang=\"fr\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>" + safe(title) + "</title>" +
    "<style>body{font:14px Arial,sans-serif;color:#202b3c;margin:28px;line-height:1.5}h1,h2{color:#101b35}h1{font-size:22px;border-bottom:3px solid #d5a642;padding-bottom:10px}h2{font-size:17px;margin-top:22px}table{width:100%;border-collapse:collapse;margin:12px 0}th,td{border:1px solid #ccd2dc;padding:8px;text-align:left}th{background:#edf0f5}.notice{border:1px solid #d5a642;padding:10px;margin:18px 0;background:#fffaf0}button,form,input,select{display:none!important}footer{margin-top:30px;border-top:1px solid #ccc;padding-top:12px;font-size:12px}@media print{body{margin:12mm}}</style></head><body>" +
    "<h1>REHOBOTH GROUP — " + safe(title) + "</h1><p>Site : " + safe(remoteContext?.siteName || state.siteName) + " · Généré le " + new Date().toLocaleString("fr-FR") + "</p>" +
    bodyHtml + "<footer>REHOBOTH GROUP · Discipline • Vision • Intégrité</footer><script>window.addEventListener(\"load\",()=>setTimeout(()=>window.print(),350));</script></body></html>");
  printWindow.document.close();
}

function printInvoice(saleKey) {
  const lines = state.sales.filter(sale => String(sale.remoteSaleId || sale.id) === String(saleKey));
  if (!lines.length) { notify("Vente introuvable pour cette facture."); return; }
  const sale = lines[0];
  const currency = sale.currency || "USD";
  const total = lines.reduce((sum, line) => sum + Number(line.total || 0), 0);
  const rows = lines.map(line => "<tr><td>" + safe(line.productName) + "</td><td>" + Number(line.quantity || 0) + "</td><td>" + money(line.unitPrice, currency) + "</td><td>" + money(line.total, currency) + "</td></tr>").join("");
  const body = "<h2>FACTURE COMMERCIALE</h2>" +
    "<p><b>Référence de vente :</b> " + safe(sale.reference || sale.remoteSaleId || sale.id) + "</p>" +
    "<p><b>Date :</b> " + safe(new Date(sale.date).toLocaleString("fr-FR")) + "</p>" +
    "<p><b>Site :</b> " + safe(sale.site || remoteContext?.siteName || state.siteName) + "</p>" +
    "<p><b>Filiale :</b> " + safe(sale.businessUnitName || "Non précisée") + "</p>" +
    "<p><b>Informations client et paiement :</b> " + safe(sale.notes || "Aucune note disponible") + "</p>" +
    "<table><thead><tr><th>Désignation</th><th>Qté</th><th>Prix unitaire</th><th>Total</th></tr></thead><tbody>" + rows + "</tbody></table>" +
    "<h2>Total : " + money(total, currency) + "</h2>" +
    "<div class=\"notice\"><b>Document commercial — non normalisé fiscalement.</b><br>Ce PDF est un justificatif interne. Il ne remplace pas une facture normalisée émise par un dispositif électronique fiscal (DEF/e-DEF) reconnu par la DGI. Il ne comporte ni code d’authentification fiscal ni QR DGI.</div>" +
    "<p>Les mentions fiscales, NIF/RCCM, TVA et données client doivent être renseignées et vérifiées dans le dispositif fiscal homologué.</p>";
  openPrintableDocument("Facture commerciale", body);
}

function printCurrentPage() {
  const main = app.querySelector("main");
  if (!main) { notify("Aucun document affiché à exporter."); return; }
  openPrintableDocument("Rapport / document", main.innerHTML);
}

function administrationPage() {
  const isPdg = String(remoteContext?.role || "").toLowerCase() === "pdg";
  return `
    <section>
      <h2>Administration des utilisateurs</h2>
      <p><b>Organisation :</b> REHOBOTH GROUP</p>
      <p><b>Votre rôle :</b> ${safe(remoteContext?.role || "Non vérifié")}</p>
      <p><b>Compte connecté :</b> ${safe(authSession?.user?.email || "Session locale")}</p>
      <p><b>Secteurs accessibles :</b> ${remoteContext?.businessUnits?.length || 0}</p>
      ${isPdg ? "<p class='offline-note'>Espace PDG : la création et l'invitation de comptes nécessitent encore la fonction serveur sécurisée et sa migration Supabase. Aucun compte ne sera créé depuis le navigateur avec des privilèges exposés.</p>" : "<p class='offline-note'>L'administration des comptes est réservée au PDG.</p>"}
    </section>
    <section><h2>Gestion polyvalente des secteurs</h2>
      <p>Un collaborateur peut basculer entre les secteurs qui lui sont accessibles avec le sélecteur « Secteur actif » dans l'en-tête.</p>
      ${(remoteContext?.businessUnits || []).map(unit => `<p>• ${safe(unit.name)} ${unit.id===selectedBusinessUnitId?" — secteur actif":""}</p>`).join("") || "<p>Aucun secteur chargé.</p>"}
    </section>`;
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
    administration: administrationPage,
    products: productsPage,
    stock: stockPage,
    treasury: treasuryPage,
    requisitions: requisitionsPage,
    "team-chat": teamChatPage,
    accounting: accountingPage,
    sales: salesPage,
    reports: reportsPage,
    settings: settingsPage
  };

  app.innerHTML = `
    ${header()}
    <main>
      ${activePage !== "dashboard" && activePage !== "settings" ? '<div class="document-toolbar"><button type="button" id="print-current" class="secondary-btn">Imprimer / enregistrer le document en PDF</button></div>' : ""}
      ${pages[activePage]()}
    </main>
    <footer>
      <p>REHOBOTH GROUP © 2026</p>
      <p>Discipline • Vision • Intégrité</p>
    </footer>
  `;
  if (!motivationAccepted) app.insertAdjacentHTML("beforeend", dailyMotivationGate());
}

app.addEventListener("click", event => {
  if (event.target.closest("#motivation-enter")) {
    motivationAccepted = true;
    localStorage.setItem(motivationTodayKey, "1");
    render();
    return;
  }
  const invoiceButton = event.target.closest("[data-invoice-id]");
  if (invoiceButton) { printInvoice(invoiceButton.dataset.invoiceId); return; }
  if (event.target.closest("#print-current")) { printCurrentPage(); return; }
  if (event.target.closest("#logout-btn") && supabase) {
    localStorage.removeItem(OFFLINE_CACHE_KEY);
    supabase.auth.signOut().then(({ error }) => {
      if (error) notify("Déconnexion impossible : " + error.message);
    });
    return;
  }

  const pageButton = event.target.closest("[data-page]");

  if (pageButton) {
    activePage = pageButton.dataset.page;
    render();
    if (activePage === "team-chat") loadTeamMessages();
    return;
  }

  const deleteButton = event.target.closest("[data-delete-product]");

  if (deleteButton) {
    const productId = deleteButton.dataset.deleteProduct;
    const product = state.products.find(p => p.id === productId);

    if (product?.remote) {
      notify("Un article Supabase ne peut pas être supprimé ici.");
      return;
    }

    if (state.sales.some(sale => sale.productId === productId)) {
      notify("Impossible : cet article possède un historique de ventes.");
      return;
    }

    if (confirm("Supprimer définitivement cet article local ?")) {
      state.products = state.products.filter(
        product => product.id !== productId
      );
      persist();
      render();
      notify("Article local supprimé.");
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

app.addEventListener("change", event => {
  if (event.target.id === "report-date") {
    reportDateFilter = event.target.value || new Date().toLocaleDateString("en-CA");
    render();
    return;
  }
  if (event.target.name === "businessUnitId") {
    selectedBusinessUnitId = event.target.value;
  }
  if (event.target.id === "active-sector") {
    selectedBusinessUnitId = event.target.value;
    loadRemoteContext().then(() => render());
  }
  if (event.target.id === "accounting-fiscal-year") {
    selectedFiscalYearId = event.target.value;
    render();
  }
});

app.addEventListener("submit", async event => {
  event.preventDefault();

  const form = event.target;
  const data = new FormData(form);

  if (form.id === "team-chat-form") {
    const message = String(data.get("message") || "").trim();
    if (!message) return;
    if (!remoteContext?.organizationId || !(authSession?.user?.id || offlineChatIdentity?.userId)) { notify("Connectez-vous une première fois à REHOBOTH GROUP pour utiliser la messagerie hors connexion."); return; }
    try {
      queueTeamMessage(message);
      form.reset();
      if (navigator.onLine) await flushTeamChatOutbox();
      else notify("Message enregistré sur cet appareil. Envoi automatique au retour d’Internet.");
    } catch (error) { notify(error.message); }
    const box = document.getElementById("team-chat-messages");
    if (box) box.scrollTop = box.scrollHeight;
    return;
  }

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
    motivationAccepted = localStorage.getItem(motivationTodayKey) === "1";
    await loadRemoteContext();
    render();
    notify("Connexion réussie.");
    return;
  }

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

    if (currency !== "CDF" && getRate(currency) <= 0) {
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
      createdAt: new Date().toISOString(),
      remote: false
    });

    persist();
    render();
    notify("Article enregistré localement.");
    return;
  }

  if (form.id === "stock-movement-form") {
    if (!navigator.onLine || !remoteContext || !supabase || !authSession) { notify("Mouvement non validé : une connexion sécurisée à Supabase est nécessaire."); return; }
    const productId = String(data.get("productId") || "");
    const movementType = String(data.get("movementType") || "");
    const quantity = Number(data.get("quantity"));
    if (!remoteContext.products.some(p => p.id === productId) || !["entry","exit","return"].includes(movementType) || !Number.isFinite(quantity) || quantity <= 0) {
      notify("Vérifiez l'article, le type et la quantité."); return;
    }
    try {
      const { data: movementId, error } = await supabase.rpc("apply_stock_movement", {
        p_site_id: remoteContext.siteId,
        p_product_id: productId,
        p_quantity: quantity,
        p_movement_type: movementType,
        p_unit_id: String(data.get("unitId") || "").trim() || null,
        p_notes: String(data.get("notes") || "").trim() || null
      });
      if (error) throw error;
      if (!movementId) throw new Error("Identifiant de mouvement absent.");
      await loadRemoteContext();
      activePage = "stock"; render();
      notify("Mouvement de stock enregistré et stock actualisé.");
    } catch (error) { notify("Mouvement refusé : " + error.message); }
    return;
  }

  if (form.id === "sale-form") {
    if (saleInProgress) return;

    if (!navigator.onLine || !supabase || !authSession || !remoteContext) {
      notify("Vente non validée : une connexion sécurisée à Supabase est nécessaire.");
      return;
    }

    const productId = String(data.get("productId") || "");
    const businessUnitId = String(data.get("businessUnitId") || "");
    const quantity = Number(data.get("quantity"));

    const businessUnit = remoteContext.businessUnits.find(
      unit => unit.id === businessUnitId
    );

    const product = state.products.find(
      item => item.id === productId && item.remote
    );

    if (!businessUnit) {
      notify("Sélectionnez une filiale valide.");
      return;
    }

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

    if (!SUPPORTED_CURRENCIES.includes(currency)) {
      notify("Devise de l'article non prise en charge.");
      return;
    }

    if (rate <= 0) {
      notify("Taux de change manquant pour " + currency + ".");
      return;
    }

    const invoiceItems = [{ product, quantity }];
    for (const suffix of ["2","3","4"]) {
      const extraId = String(data.get("productId"+suffix) || "");
      const extraQtyRaw = String(data.get("quantity"+suffix) || "").trim();
      if (!extraId && !extraQtyRaw) continue;
      const extraProduct = state.products.find(item => item.id === extraId && item.remote);
      const extraQty = Number(extraQtyRaw);
      if (!extraProduct || !Number.isInteger(extraQty) || extraQty <= 0 || extraQty > extraProduct.stock) {
        notify("Vérifiez les articles supplémentaires et leurs quantités (stock disponible)."); return;
      }
      if ((extraProduct.currency || "USD") !== currency) {
        notify("Tous les articles d'une même facture doivent utiliser la même devise."); return;
      }
      invoiceItems.push({ product: extraProduct, quantity: extraQty });
    }
    if (String(data.get("paymentReceived") || "") !== "yes") {
      notify("Confirmez la réception effective du paiement avant de valider la vente."); return;
    }
    const total = invoiceItems.reduce((sum, row) => sum + Number(row.product.salePrice) * row.quantity, 0);

    if (!Number.isFinite(total) || total < 0) {
      notify("Montant de vente invalide.");
      return;
    }

    const reference = "RB-" +
      Date.now().toString(36).toUpperCase() + "-" +
      Math.random().toString(36).slice(2, 7).toUpperCase();

    saleInProgress = true;
    render();

    try {
      const { data: saleId, error } = await supabase.rpc(
        "register_sale_v2",
        {
          p_site_id: remoteContext.siteId,
          p_business_unit_id: businessUnitId,
          p_reference: reference,
          p_items: invoiceItems.map(row => ({
            product_id: row.product.id,
            quantity: row.quantity,
            unit_price: Number(row.product.salePrice)
          })),
          p_currency: currency,
          p_exchange_rate: rate,
          p_notes: "REHOBOTH BUSINESS CONTROL | Client: " + (String(data.get("customerName") || "").trim() || "non renseigné") + " | Téléphone client: " + (String(data.get("customerPhone") || "").trim() || "non renseigné") + " | Paiement déclaré reçu: " + String(data.get("paymentMethod") || "non précisé") + " | Référence: " + (String(data.get("paymentReference") || "").trim() || "non fournie")
        }
      );

      if (error) throw error;

      if (!saleId) {
        throw new Error("Supabase n'a pas retourné l'identifiant de vente.");
      }

      await loadRemoteContext();

      notify(
        "Facture enregistrée pour " + businessUnit.name +
        " (" + invoiceItems.length + " article(s), " + money(total, currency) + "). Stock synchronisé. Référence : " + reference
      );
    } catch (error) {
      console.error("Erreur enregistrement vente :", error);
      notify("Vente non confirmée : " + error.message);
    } finally {
      saleInProgress = false;
      render();
    }

    return;
  }

  if (form.id === "settings-form") {
    const siteName = String(data.get("siteName")).trim();
    const currency = String(data.get("currency"));

    if (!siteName || !SUPPORTED_CURRENCIES.includes(currency)) {
      notify("Vérifiez les paramètres.");
      return;
    }

    if (
      remoteContext &&
      !remoteContext.sites.some(site => site.name === siteName)
    ) {
      notify("Ce site n'est pas encore disponible dans Supabase.");
      return;
    }

    state.siteName = siteName;
    state.settings.currency = currency;

    persist();
    await loadRemoteContext();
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

restoreOfflineSnapshot();
render();
initializeSupabase();

window.addEventListener("offline", () => {
  remoteStatus = "Hors connexion — copie locale disponible en consultation. Les opérations serveur sont suspendues.";
  render();
});
window.addEventListener("online", async () => {
  if (supabase && authSession) { await loadRemoteContext(); await flushTeamChatOutbox(); }
  else initializeSupabase();
});
window.addEventListener("focus", () => { if (navigator.onLine) flushTeamChatOutbox(); });
document.addEventListener("visibilitychange", () => { if (!document.hidden && navigator.onLine) flushTeamChatOutbox(); });

const status = document.getElementById("app-status");
if (status) status.textContent = "Application initialisée — connexion en arrière-plan.";
