export type ImportLanguage = "en" | "de";

const texts = {
  camtDocument: { en: "This file is not a CAMT bank statement.", de: "Diese Datei ist kein CAMT-Kontoauszug." },
  camtType: { en: "Use a CAMT.052 or CAMT.053 bank statement.", de: "Verwende einen Kontoauszug im Format CAMT.052 oder CAMT.053." },
  paypalColumns: { en: "Required columns are missing from the PayPal CSV file.", de: "In der PayPal-CSV-Datei fehlen erforderliche Spalten." },
  bankColumns: { en: "Required columns are missing from the VR Bank CSV file.", de: "In der VR-Bank-CSV-Datei fehlen erforderliche Spalten." },
  invalidFile: { en: "This file could not be read. Check the export and try again.", de: "Diese Datei konnte nicht gelesen werden. Prüfe den Export und versuch es noch einmal." },
  importFailed: { en: "This file could not be imported. Try again in a minute.", de: "Diese Datei konnte nicht importiert werden. Versuch es in einer Minute noch einmal." },
};

type ImportErrorKey = "camtDocument" | "camtType" | "paypalColumns" | "bankColumns" | "invalidFile";

// Callers can select a language from the error key.
export class ImportFileError extends Error {
  constructor(readonly key: ImportErrorKey) {
    super(texts[key].en);
  }
}

export function importErrorText(error: unknown, language: ImportLanguage): string {
  return texts[error instanceof ImportFileError ? error.key : "importFailed"][language];
}
