import type { Page } from "playwright";

export interface FieldInfo {
  /** Stable key used in test cases: name, id, or label text. */
  key: string;
  selector: string;
  kind: "text" | "email" | "password" | "number" | "tel" | "url" | "date" | "textarea" | "select" | "checkbox" | "radio";
  required: boolean;
  label: string;
  options?: string[];
  maxLength?: number;
  min?: string;
  max?: string;
}

/** Find the visible, fillable fields of the main form on the page. */
export async function discoverFields(page: Page, formSelector?: string): Promise<FieldInfo[]> {
  return page.evaluate((formSel) => {
    const root: ParentNode =
      (formSel ? document.querySelector(formSel) : null) ??
      Array.from(document.querySelectorAll("form")).sort(
        (a, b) => b.querySelectorAll("input,select,textarea").length - a.querySelectorAll("input,select,textarea").length,
      )[0] ??
      document;

    const cssEscape = (s: string) => (window.CSS && CSS.escape ? CSS.escape(s) : s.replace(/[^\w-]/g, "\\$&"));
    const out: any[] = [];
    const seen = new Set<string>();
    root.querySelectorAll("input,select,textarea").forEach((el: any, i: number) => {
      const type = (el.getAttribute("type") || (el.tagName === "TEXTAREA" ? "textarea" : el.tagName === "SELECT" ? "select" : "text")).toLowerCase();
      if (["hidden", "submit", "button", "reset", "image", "file"].includes(type)) return;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0 && type !== "checkbox" && type !== "radio") return;

      const labelEl = el.labels?.[0] ?? (el.id ? document.querySelector(`label[for="${cssEscape(el.id)}"]`) : null);
      const label = (labelEl?.textContent || el.getAttribute("aria-label") || el.placeholder || el.name || el.id || `field ${i + 1}`).trim().replace(/\s+/g, " ");
      const key = el.name || el.id || label;
      if (type === "radio") {
        if (seen.has("radio:" + key)) return;
        seen.add("radio:" + key);
      }
      let selector = el.id ? `#${cssEscape(el.id)}` : el.name ? `${el.tagName.toLowerCase()}[name="${el.name}"]` : "";
      if (!selector) {
        el.setAttribute("data-kiroshadow", String(i));
        selector = `[data-kiroshadow="${i}"]`;
      }
      out.push({
        key,
        selector,
        kind: ["text", "email", "password", "number", "tel", "url", "date", "textarea", "select", "checkbox", "radio"].includes(type) ? type : "text",
        required: !!el.required,
        label,
        options: el.tagName === "SELECT" ? Array.from(el.options).map((o: any) => o.value).filter(Boolean) : undefined,
        maxLength: el.maxLength > 0 ? el.maxLength : undefined,
        min: el.min || undefined,
        max: el.max || undefined,
      });
    });
    return out;
  }, formSelector ?? null);
}

export type VariantName = "valid" | "invalid" | "edge" | "empty" | "xss";
export const XSS_PAYLOAD = `<img src=x onerror="window.__kiroshadow_xss=1">`;

export interface GeneratedCase {
  name: string;
  description: string;
  values: Record<string, string | boolean>;
  expect: "accepted" | "rejected" | "safe";
}

function validValue(f: FieldInfo): string | boolean {
  const l = `${f.key} ${f.label}`.toLowerCase();
  switch (f.kind) {
    case "email": return "ada.lovelace@example.com";
    case "password": return "Str0ng!Passw0rd#42";
    case "number": {
      const lo = f.min !== undefined && f.min !== "" ? Number(f.min) : 0;
      const hi = f.max !== undefined && f.max !== "" ? Number(f.max) : Infinity;
      return String(Math.min(hi, Math.max(lo, 25)));
    }
    case "tel": return "+14155550123";
    case "url": return "https://example.com";
    case "date": return "1990-05-17";
    case "checkbox": return true;
    case "radio": return true;
    case "select": return f.options?.[0] ?? "";
    case "textarea": return "Hello! This is a short, friendly message.";
    default:
      if (/e-?mail/.test(l)) return "ada.lovelace@example.com";
      if (/phone|tel/.test(l)) return "+14155550123";
      if (/user(name)?/.test(l)) return "ada_lovelace";
      if (/first/.test(l)) return "Ada";
      if (/last|surname/.test(l)) return "Lovelace";
      if (/name/.test(l)) return "Ada Lovelace";
      if (/zip|postal/.test(l)) return "94105";
      if (/city/.test(l)) return "London";
      return "Sample text";
  }
}

function invalidValue(f: FieldInfo): string | boolean {
  switch (f.kind) {
    case "email": return "not-an-email";
    case "password": return "123";
    case "number": return f.min !== undefined && f.min !== "" ? String(Number(f.min) - 1) : "-1";
    case "tel": return "abc";
    case "url": return "htp:/broken";
    case "date": return "9999-99-99";
    case "checkbox": return false;
    case "radio": return false;
    case "select": return "";
    default: return "";
  }
}

function edgeValue(f: FieldInfo): string | boolean {
  switch (f.kind) {
    case "email": return "very.long+tag-test@sub.example.co.uk";
    case "password": return "p".repeat(200);
    case "number": return f.max ? String(f.max) : "2147483647";
    case "tel": return "+0000000000000";
    case "url": return "https://example.com/" + "a".repeat(300);
    case "date": return "1900-01-01";
    case "checkbox": return true;
    case "radio": return true;
    case "select": return f.options?.[f.options.length - 1] ?? "";
    case "textarea": return "Emoji 😀🎃 and 日本語 and العربية\n" + "x".repeat(2000);
    default: return "Zoë 😀 O'Brien-日本 " + "x".repeat(120);
  }
}

export function generateCases(fields: FieldInfo[], variants: VariantName[]): GeneratedCase[] {
  const build = (fn: (f: FieldInfo) => string | boolean) =>
    Object.fromEntries(fields.map((f) => [f.key, fn(f)])) as Record<string, string | boolean>;

  const defs: Record<VariantName, () => GeneratedCase> = {
    valid: () => ({ name: "valid", description: "Realistic, correct data in every field", values: build(validValue), expect: "accepted" }),
    invalid: () => ({ name: "invalid", description: "Wrong formats and missing values", values: build(invalidValue), expect: "rejected" }),
    edge: () => ({ name: "edge", description: "Unicode, emoji, very long text, boundary numbers", values: build(edgeValue), expect: "accepted" }),
    empty: () => ({ name: "empty", description: "Every field left blank", values: build((f) => (f.kind === "checkbox" || f.kind === "radio" ? false : "")), expect: "rejected" }),
    xss: () => ({
      name: "xss",
      description: "Script-injection payload in every text field",
      values: build((f) => (["text", "textarea"].includes(f.kind) ? XSS_PAYLOAD : validValue(f))),
      expect: "safe",
    }),
  };
  return variants.map((v) => defs[v]());
}
