import { SubComponentBase } from './SubComponentBase';

export class SearchSelector extends SubComponentBase {
  constructor(private selectorId: string, contextSelectorId?: string) {
    super(contextSelectorId);
  }

  private findContextualItem(suffix: string): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findScope().document().findByTestId(`${this.selectorId}-${suffix}`);
  }

  findItem(name: string, useMenuList: boolean): Cypress.Chainable<JQuery<HTMLElement>> {
    const list = useMenuList ? this.findMenuList() : this.findResultTableList();
    return list.contains(name).should('exist');
  }

  selectItem(name: string, useMenuList = false): void {
    this.findItem(name, useMenuList).click();
  }

  findSearchInput(): Cypress.Chainable<JQuery<HTMLInputElement>> {
    return this.findContextualItem('search').find('input');
  }

  findToggleButton(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findContextualItem('toggle');
  }

  findResultTableList(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findContextualItem('table-list');
  }

  findSearchHelpText(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findContextualItem('searchHelpText');
  }

  findMenu(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findContextualItem('menu');
  }

  findMenuList(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findContextualItem('menuList');
  }

  shouldBeOutside(containerTestId: string): this {
    this.findMenu().should(($menu) => {
      expect(
        $menu.closest(`[data-testid="${containerTestId}"]`),
        `menu is portaled outside ${containerTestId}`,
      ).to.have.length(0);
    });
    return this;
  }

  // Search for an item by typing into the search input
  searchItem(name: string): void {
    this.findSearchInput().clear().type(name);
  }

  // Perform the entire process: open, search, and select
  openAndSelectItem(name: string, useMenuList = false): void {
    this.findToggleButton().click();
    this.searchItem(name);
    this.selectItem(name, useMenuList);
  }
}
