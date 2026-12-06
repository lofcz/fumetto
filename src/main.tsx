import React from "react";
import { createRoot } from "react-dom/client";
import "@/assets/styles/fonts.scss";
import "@/assets/styles/global.scss";
import { loadAllLocales } from "@/i18n/i18n-util.sync";
import { getFumettoLocale, setFumettoLocale } from "@/i18n/locale";
import { loadUiPreferences } from "@/store/persistence";
import { useUiStore } from "@/store/uiStore";
import { App } from "./App";

loadAllLocales();

const savedPrefs = loadUiPreferences();
const initialLocale = savedPrefs.locale ?? getFumettoLocale();
setFumettoLocale(initialLocale);
useUiStore.getState().setLocale(initialLocale);

const rootElement = document.getElementById("root");
if (!rootElement) {
  throw new Error("Fumetto mount root element (#root) was not found.");
}

createRoot(rootElement).render(
  <React.StrictMode>
    <App initialLocale={initialLocale} />
  </React.StrictMode>,
);
