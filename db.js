
const DB_KEY = "rehoboth_business_control_v1";

export const SUPPORTED_CURRENCIES = [
  "USD",
  "CDF",
  "UGX",
  "KES",
  "RWF"
];

export function freshState() {
  return {
    version: 3,
    siteName: "Site principal",
    products: [],
    sales: [],
    users: [],
    sites: [],
    settings: {
      currency: "USD",
      language: "fr",
      company: "REHOBOTH GROUP",
      referenceCurrency: "CDF",
      exchangeRates: {
        USD: 2800,
        CDF: 1,
        UGX: 0.75,
        KES: 21,
        RWF: 2.1
      }
    },
    lastUpdated: new Date().toISOString()
  };
}

function normalizeRecord(record, type) {
  if (!record || typeof record !== "object") {
    return record;
  }

  return {
    ...record,
    currency: SUPPORTED_CURRENCIES.includes(record.currency)
      ? record.currency
      : "USD",

    exchangeRateCdfPerUnit:
      Number(record.exchangeRateCdfPerUnit) > 0
        ? Number(record.exchangeRateCdfPerUnit)
        : null,

    currencyHistory:
      record.currencyHistory ||
      (type === "sale" ? "legacy" : undefined)
  };
}

function normalizeState(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("Structure de données locale invalide.");
  }

  const defaults = freshState();

  return {
    ...defaults,
    ...data,
    version: 3,

    settings: {
      ...defaults.settings,
      ...(data.settings && typeof data.settings === "object" && !Array.isArray(data.settings) ? data.settings : {}),
      referenceCurrency: "CDF",

      exchangeRates: {
        ...defaults.settings.exchangeRates,
        ...(data.settings?.exchangeRates && typeof data.settings.exchangeRates === "object" ? data.settings.exchangeRates : {}),
        CDF: 1
      }
    },

    products: Array.isArray(data.products)
      ? data.products.map(p => normalizeRecord(p, "product"))
      : [],

    sales: Array.isArray(data.sales)
      ? data.sales.map(s => normalizeRecord(s, "sale"))
      : [],

    users: Array.isArray(data.users)
      ? data.users
      : [],

    sites: Array.isArray(data.sites)
      ? data.sites
      : []
  };
}

export function loadData() {
  try {
    const saved = localStorage.getItem(DB_KEY);

    if (!saved) {
      const initial = freshState();
      saveData(initial);
      return initial;
    }

    return normalizeState(JSON.parse(saved));

  } catch (error) {
    console.error("Erreur de lecture:", error);

    throw new Error(
      "Impossible de lire les données. Vérifiez le stockage local."
    );
  }
}

export function saveData(data) {
  try {
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      throw new Error("Données à sauvegarder invalides.");
    }
    data.lastUpdated = new Date().toISOString();

    localStorage.setItem(
      DB_KEY,
      JSON.stringify(data)
    );

    return true;

  } catch (error) {
    console.error("Erreur de sauvegarde:", error);

    throw new Error(
      "Sauvegarde impossible. Vérifiez l'espace disponible."
    );
  }
}

export function exportData() {
  const data = loadData();

  const blob = new Blob(
    [JSON.stringify(data, null, 2)],
    { type: "application/json" }
  );

  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");

  link.href = url;
  link.download = "rehoboth-business-backup.json";
  link.click();

  URL.revokeObjectURL(url);
}

export function importData(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();

    reader.onload = () => {
      try {
        const data = JSON.parse(reader.result);

        if (
          !data ||
          typeof data !== "object" ||
          Array.isArray(data)
        ) {
          throw new Error("Fichier invalide.");
        }

        if (
          !Array.isArray(data.products) ||
          !Array.isArray(data.sales)
        ) {
          throw new Error(
            "Structure de sauvegarde invalide."
          );
        }

        const restored = normalizeState(data);

        saveData(restored);
        resolve(restored);

      } catch (error) {
        reject(error);
      }
    };

    reader.onerror = () => {
      reject(
        new Error("Lecture du fichier impossible.")
      );
    };

    reader.readAsText(file);
  });
}
