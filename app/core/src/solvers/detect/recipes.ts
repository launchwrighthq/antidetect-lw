// The site recipes of spec 2.4: one page shape each, solved as an image text
// captcha. A new recipe is one entry in SITE_RECIPES.

import { isInternalHost } from "../../warmup/linkRules.ts";

export interface SiteRecipe {
  /** The Challenge.recipe value, such as "facebook-text". */
  id: string;
  label: string;
  /** The image host, and the page hosts that make a tab a candidate; each matches its subdomains. */
  hosts: readonly string[];
  /** The path the captcha image URL starts with. */
  imagePathPrefix: string;
  /** Visible labels of the submit button; the first submit button of the form when none matches. */
  submitLabels: readonly string[];
}

export const SITE_RECIPES: readonly SiteRecipe[] = [
  {
    id: "facebook-text",
    label: "Facebook text captcha",
    hosts: ["facebook.com", "instagram.com"],
    imagePathPrefix: "/captcha/tfbimage/",
    submitLabels: ["Next"],
  },
];

export function recipeOnHost(host: string): boolean {
  return SITE_RECIPES.some((recipe) => recipe.hosts.some((domain) => isInternalHost(host, domain)));
}
