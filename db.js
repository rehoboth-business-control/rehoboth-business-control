
const DB_KEY = "rehoboth_business_control_v1";

export function freshState() {
  return {
    version: 1,
    siteName: "Site principal",
    products: [],
    sales: [],
    users: [],
    sites: [],
    settings: {
      currency: "USD",
      language: "fr",
      company: "REHOBOTH GROUP"
    },
    lastUpdated: new Date().toISOString()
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

    const data = JSON.parse(saved);
    const defaults = freshState();

    return {
      ...defaults,
      ...data,
      settings: {
        ...defaults.settings,
        ...(data.settings || {})
      },
      products: Array.isArray(data.products)
        ? data.products : [],
      sales: Array.isArray(data.sales)
        ? data.sales : [],
      users: Array.isArray(data.users)
        ? data.users : [],
      sites: Array.isArray(data.sites)
        ? data.sites : []
    };
  } catch (error) {
    console.error("Erreur de lecture:", error);
    throw new Error(
      "Impossible de lire les données. Vérifiez le stockage local."
    );
  }
}

export function saveData(data) {
  try {
    data.lastUpdated = new Date().toISOString();
    localStorage.setItem(DB_KEY, JSON.stringify(data));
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
          throw new Error("Structure de sauvegarde invalide.");
        }

        const defaults = freshState();

        const restored = {
          ...defaults,
          ...data,
          settings: {
            ...defaults.settings,
            ...(data.settings || {})
          },
          products: data.products,
          sales: data.sales,
          users: Array.isArray(data.users) ? data.users : [],
          sites: Array.isArray(data.sites) ? data.sites : []
        };

        saveData(restored);
        resolve(restored);
      } catch (error) {
        reject(error);
      }
    };

    reader.onerror = () => {
      reject(new Error("Lecture du fichier impossible."));
    };

    reader.readAsText(file);
  });
}
