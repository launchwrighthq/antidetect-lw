// locator and the getBy* members, shared by the page members and Frame.

import type { ToolDriver } from "./driver.ts";
import { Locator } from "./locator.ts";
import { labelSelector, placeholderSelector, roleSelector, textSelector } from "./selector_syntax.ts";

export interface ExactOptions {
  exact?: boolean;
}

export abstract class LocatorFactory {
  /** The driver and the frame id that a new locator runs on. */
  abstract _locatorScope(): [ToolDriver, string | null];

  locator(selector: string): Locator {
    const [driver, frameId] = this._locatorScope();
    return new Locator(driver, selector, frameId);
  }

  getByRole(role: string, options: ExactOptions & { name?: string } = {}): Locator {
    return this.locator(roleSelector(role, options.name, options.exact));
  }

  getByText(text: string, options: ExactOptions = {}): Locator {
    return this.locator(textSelector(text, options.exact));
  }

  getByLabel(text: string, options: ExactOptions = {}): Locator {
    return this.locator(labelSelector(text, options.exact));
  }

  getByPlaceholder(text: string, options: ExactOptions = {}): Locator {
    return this.locator(placeholderSelector(text, options.exact));
  }
}
