/**
 * Every word press draws in a panel of its own accord: the buttons, the
 * headings it composes from a resource's name, the toasts, the table's
 * chrome. What the app named - a resource's label, a field's, an action's -
 * is the app's already, and is not here.
 *
 * Each is a plain string, so it can cross to a client component, with
 * `{name}` where something is filled in. A resource's name fills four:
 *
 *     {singular}  {plural}   lowercased, as English writes them mid-sentence
 *     {Singular}  {Plural}   as the resource says them: 'Product', 'Products'
 *
 * A language that capitalises its nouns writes `Neues {Singular}`. A count
 * names its noun with `{noun}`: the resource's singular when the count is
 * one, its label otherwise - a resource has two forms, so that is the
 * choice there is. Words that follow a count without a noun (`{count}
 * selected`) are one string.
 *
 * Defined with no imports, so the browser can load it too.
 */
export const english = {
  /**
   * The language these words are in, written as Intl takes it. Money,
   * dates and the dashboard's counts are written in it where neither the
   * column nor its resource names a locale of its own.
   */
  locale: 'en',

  // The panel's own pages, links and headings.
  dashboard: 'Dashboard',
  dashboardDescription: 'Everything in the panel, at a glance.',
  dashboardTenantDescription: 'Everything in {tenant}.',
  plugins: 'Plugins',
  /** What the tenant switcher calls the tenants, when the tenancy gives no label. */
  tenants: 'Teams',
  /** The switcher's link to the page that creates a tenant, and that page's heading, when the registration gives no title. */
  newTenant: 'New team',
  newTenantDescription: 'Name it, and you can start working in it.',
  newTenantSubmit: 'Create',
  /** The switcher's link to the current tenant's settings, and that page's heading, when the profile gives no title. */
  tenantProfile: 'Team settings',
  tenantProfileDescription: 'Everything about {tenant}.',
  tenantSaved: 'Saved.',
  newRecord: 'New {singular}',
  createDescription: 'Add a {singular} to {plural}.',
  /** A create form filled from another record. */
  duplicateDescription: 'A copy of {title}. Nothing is saved until you create it.',
  /** The row menu's and the edit page's Duplicate. */
  duplicate: 'Duplicate',
  createSubmit: 'Create {singular}',
  editDescription: 'Edit this {singular}.',
  saveChanges: 'Save changes',
  /** The crumb of a create page, and of an edit page. */
  crumbNew: 'New',
  crumbEdit: 'Edit',
  breadcrumb: 'Breadcrumb',
  loading: 'Loading',

  // Toasts after a save, a delete or an action.
  created: '{Singular} created.',
  saved: '{Singular} saved.',
  deleted: '{Singular} deleted.',
  /** A bulk action that says what it did: '3 products archived.' */
  bulkDone: '{count} {noun} {done}.',
  /** One that does not: 'Export: 3 products.' */
  bulkRan: '{label}: {count} {noun}.',
  bulkDeleted: '{count} {noun} deleted.',
  /** A row action that says what it did: 'Product paused.' */
  rowDone: '{Singular} {done}.',
  /** One that does not, with the row's title: 'Send: Lamp.' */
  rowRan: '{label}: {title}.',
  resourceRan: '{label}: done.',

  // What a save is refused with, under the field.
  relationUnlisted: 'Choose one of the listed {plural}.',
  /** A field required by its condition, left empty. */
  fillIn: 'Fill in this field.',
  /** An option offered only under a condition, picked when it was not offered. */
  notAnOption: 'Choose one of the options offered.',
  chooseFile: 'Choose a file.',
  chooseImage: 'Choose a PNG, JPEG, WebP, GIF or AVIF image.',
  fileNotAccepted: 'That type of file is not accepted here.',
  /** `{size}` is the limit, written '2 MB'. */
  fileTooLarge: 'Choose a file of {size} or less.',
  uploadExpired: 'That upload has expired. Choose the file again.',
  uploadNeedsScript: 'Uploading here needs JavaScript. Turn it on and choose the file again.',

  // What the browser says before a form is sent, from the schema's own limits.
  checkInvalid: 'This value is not valid.',
  checkNumber: 'Enter a number.',
  checkChoice: 'Choose one of the options.',
  checkEmail: 'Enter a valid email address.',
  checkUrl: 'Enter a valid URL.',
  checkDate: 'Enter a valid date.',
  checkMinLength: 'Use at least {min} characters.',
  checkMaxLength: 'Use at most {max} characters.',
  checkMinimum: 'Must be {min} or more.',
  checkMaximum: 'Must be {max} or less.',
  checkAbove: 'Must be more than {min}.',
  checkBelow: 'Must be less than {max}.',
  checkMultipleOf: 'Must be a multiple of {step}.',
  checkMinItems: 'Choose at least {min}.',
  checkMaxItems: 'Choose at most {max}.',
  checkMinRows: 'Add at least {min}.',
  checkMaxRows: 'Add at most {max}.',
  checkUnique: 'Choose each one only once.',

  // Buttons and what they say while they work.
  cancel: 'Cancel',
  delete: 'Delete',
  edit: 'Edit',
  preview: 'Preview',
  opening: 'Opening…',
  saving: 'Saving…',
  sending: 'Sending…',
  working: 'Working…',
  /** A create form in steps: on to the next, and back to the last. */
  nextStep: 'Next',
  previousStep: 'Back',
  /** Over the steps, for a screen reader: `{step}` of `{count}`. */
  stepOf: 'Step {step} of {count}',

  // A form refused by something in front of the app - a CDN's rate limit,
  // the host's edge - rather than by the app, which says it in its own words.
  tooManyAttempts: 'Too many attempts. Try again in {seconds} seconds.',
  tooManyAttemptsLater: 'Too many attempts. Try again later.',
  deleting: 'Deleting…',
  remove: 'Remove',
  /** A yes or no column. */
  yes: 'Yes',
  no: 'No',
  /** An optional select's empty choice. */
  none: 'None',
  /** A required select whose choice was taken away by another field. */
  chooseOne: 'Choose one',
  /** A select of several with nothing picked. */
  chooseSome: 'Choose any',

  // What a form asks before a link, or signing out, loses what was typed.
  leaveUnsaved: 'Leave without saving?',
  leaveUnsavedDescription: 'What you changed on this page has not been saved.',
  leave: 'Leave',
  stay: 'Stay',

  // The table.
  search: 'Search {plural}…',
  searchLabel: 'Search {plural}',
  columns: 'Columns',
  showColumns: 'Show columns',
  export: 'Export',
  actions: 'Actions',
  selectPage: 'Select every {singular} on this page',
  selectRow: 'Select row',
  selectedRows: 'Selected rows',
  selected: '{count} selected',
  clearSelection: 'Clear selection',
  noRecords: 'No {plural} found.',
  /** The rows the list has: '12 products'. */
  count: '{count} {noun}',
  page: 'Page {page} of {pages}',
  previousPage: 'Previous page',
  nextPage: 'Next page',
  /** A select filter's every-row choice; `{label}` is the filter's, lowercased, `{Label}` as written. */
  filterAll: 'All {label}',
  filterFrom: '{Label} from',
  filterTo: '{Label} to',

  // What the table asks before it happens.
  confirmDelete: 'Delete this {singular}?',
  confirmRowAction: '{label} this {singular}?',
  confirmResourceAction: '{label}?',
  confirmBulkDelete: 'Delete {count} {noun}?',
  confirmBulkAction: '{label}: {count} {noun}?',
  confirmDeleteOne: 'It is removed for good. This cannot be undone.',
  confirmDeleteMany: 'They are removed for good. This cannot be undone.',
  confirmUndone: 'This cannot be undone.',

  // A blocks field.
  noBlocks: 'No blocks yet.',
  retiredBlock: 'One block is of a kind no longer offered, and saving removes it.',
  retiredBlocks: '{count} blocks are of a kind no longer offered, and saving removes them.',
  moveUp: 'Move up',
  moveDown: 'Move down',
  addBlock: 'Add block',

  // A list field: rows of the same fields.
  noRows: 'No rows yet.',
  row: 'Row {number}',
  addRow: 'Add row',
  /** A unique field in a list's rows, given a value another row has. */
  alreadyChosen: 'Another row already has this.',

  // A custom field laid out full: the button that opens it over the window, and the one that closes it.
  openEditor: 'Open {label}',
  closeEditor: 'Done',

  // A file on its way straight to storage.
  uploading: 'Uploading…',
  uploadUnfinished: 'Wait for the upload to finish.',
  uploadFailed: 'The upload did not finish. Choose the file again.',

  // The frame: the sidebar, the light and dark switch, the user menu.
  toggleSidebar: 'Toggle Sidebar',
  sidebar: 'Sidebar',
  sidebarDescription: 'Displays the mobile sidebar.',
  close: 'Close',
  theme: 'Theme',
  light: 'Light',
  dark: 'Dark',
  system: 'System',
  signOut: 'Sign out',

  // The plugins page.
  pluginsDescription:
    'Installed for this panel. A plugin runs on its own server; it sees what you grant it here and nothing else.',
  pluginsTenantDescription:
    'Installed for {tenant}. A plugin runs on its own server; it sees what you grant it here and nothing else.',
  pluginRefused: 'That plugin cannot be installed',
  pluginInstall: 'Install {plugin}',
  pluginAdds: 'It adds',
  pluginCan: 'It can',
  pluginSeesNothing: 'See nothing of yours beyond its own records.',
  pluginRunsAt: 'It runs at',
  /** One resource a plugin may read, as the person installing it reads it. */
  pluginScopeRead: 'See your {plural}: be told when one changes, and which one its own records point to.',
  install: 'Install',
  installing: 'Installing…',
  uninstall: 'Uninstall',
  removing: 'Removing…',
  pluginSecretHelp:
    "Give the plugin these, so it can tell this panel's calls from anyone else's. The secret is shown until you confirm.",
  installation: 'Installation',
  secret: 'Secret',
  copySecret: 'Copy the secret',
  secretCopied: "I've copied it",
  installAPlugin: 'Install a plugin',
  nothingInstalled: 'Nothing is installed yet.',
  addAnother: 'Add another.',
  manifestUrl: 'Manifest url',
  manifestHelp: "The plugin's manifest. You review what it asks for before anything is installed.",
  reading: 'Reading…',
  review: 'Review',
  manifestUnreadable: 'The manifest could not be read.',
  pluginChanged: 'The plugin changed since you reviewed it. Review it again.',
  pluginAlreadyInstalled: '{plugin} is already installed.',
  pluginClash: 'Another plugin already adds {resource}.',
  pluginInstalled: '{plugin} installed. Copy its secret into the plugin.',
  pluginUninstalled: '{plugin} uninstalled.',
}

/** Every word a panel draws; `english` is the whole set, and what a panel's `messages` are merged over. */
export type Messages = { [Key in keyof typeof english]: string }

/**
 * A template with its `{name}`s filled: format('New {singular}', { singular:
 * 'product' }). A name it is not given is left as written, so a missing
 * value shows rather than vanishing.
 */
export function format(template: string, values: Record<string, string | number> = {}): string {
  return template.replace(/\{(\w+)\}/g, (whole, name: string) => (name in values ? String(values[name]) : whole))
}

/** The four ways a template names a resource, from its two forms. */
export function nouns(
  singular: string,
  plural: string,
): { singular: string; Singular: string; plural: string; Plural: string } {
  return { singular: singular.toLowerCase(), Singular: singular, plural: plural.toLowerCase(), Plural: plural }
}

/** A count and the noun for it: the singular when the count is one, the label otherwise, lowercased. */
export function counted(count: number, singular: string, plural: string): { count: number; noun: string } {
  return { count, noun: (count === 1 ? singular : plural).toLowerCase() }
}

/** English, with what the app gave over it. A key it left out, or gave as something other than a string, stays English. */
export function merged(given: Partial<Messages> | null | undefined): Messages {
  const words: Messages = { ...english }

  for (const [key, value] of Object.entries(given ?? {})) {
    if (key in english && typeof value === 'string') words[key as keyof Messages] = value
  }

  return words
}
