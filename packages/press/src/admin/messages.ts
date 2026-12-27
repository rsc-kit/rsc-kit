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
  /** Over a tenant's form when Better Auth refuses: another organization has its slug, or the visitor has as many as they may. */
  tenantTaken: 'That name is taken. Try another.',
  tenantLimit: 'You cannot create another.',
  /** The switcher's link to the current tenant's settings, and that page's heading, when the profile gives no title. */
  tenantProfile: 'Team settings',
  tenantProfileDescription: 'Everything about {tenant}.',
  tenantSaved: 'Saved.',
  newRecord: 'New {singular}',
  createDescription: 'Add one to {plural}.',
  /** A create form filled from another record. */
  duplicateDescription: 'A copy of {title}. Nothing is saved until you create it.',
  /** The row menu's and the edit page's Duplicate. */
  duplicate: 'Duplicate',
  createSubmit: 'Create {singular}',
  editDescription: 'Edit this {singular}.',
  saveChanges: 'Save changes',
  /** The crumb of a create page, of an edit page, and of one that is an edit page or a view. */
  crumbNew: 'New',
  crumbEdit: 'Edit',
  crumbRecord: 'Details',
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

  // A save of a record someone else saved since its form was opened: a
  // resource's `version`.
  recordChanged: 'Someone changed this since you opened it. Nothing you typed is lost, and nothing was saved.',
  seeLatest: 'See the latest',
  saveAnyway: 'Save mine anyway',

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
  addressNotFetched:
    'That address could not be fetched. It has to be a public https:// address that leads to the file itself.',
  uploadNeedsScript: 'Uploading here needs JavaScript. Turn it on and choose the file again.',

  // What the browser says before a form is sent, from the schema's own limits.
  checkInvalid: 'This value is not valid.',
  checkNumber: 'Enter a number.',
  checkChoice: 'Choose one of the options.',
  checkEmail: 'Enter a valid email address.',
  checkUrl: 'Enter a valid URL.',
  checkDate: 'Enter a valid date.',
  checkColor: 'Enter a color like #1d4ed8.',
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
  /** A record's page for a visitor who may not edit it, in its row's menu. */
  view: 'View',
  /** Under a record's related records: the rest of them, in their own list. */
  viewAll: 'View all',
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
  /** Over a checkboxes field: the box that ticks every one. */
  selectAll: 'Select all',
  /** A relation with too many rows for a select, searched as it is typed in. */
  searching: 'Searching…',
  searchFailed: 'That search failed. Try again.',
  /** A form's summary that could not be worked out again: what it says is of before. */
  summaryFailed: 'Not up to date. Change something to try again.',
  noChoices: 'Nothing found.',
  moreChoices: 'Type to find more.',
  /** Its buttons, for a screen reader. */
  showChoices: 'Show choices',
  clearChoice: 'Clear',
  removeChoice: 'Remove {label}',
  /** A secret field on an edit: whether the record holds one, and how to keep or empty it. */
  secretSet: 'Set',
  secretNotSet: 'Not set',
  secretKeep: 'Leave empty to keep it',
  secretClear: 'Clear',
  /** The eye beside a password or a secret, for a screen reader: it shows what was typed. */
  showPassword: 'Show password',
  /** The swatch in a color field, for a screen reader: it opens the picker. */
  pickColor: 'Pick {label}',
  /** The buttons beside a number, for a screen reader. */
  increase: 'Increase',
  decrease: 'Decrease',

  // What a form asks before a link, or signing out, loses what was typed.
  leaveUnsaved: 'Leave without saving?',
  leaveUnsavedDescription: 'What you changed on this page has not been saved.',
  leave: 'Leave',
  stay: 'Stay',

  // The table.
  search: 'Search {plural}…',
  searchLabel: 'Search {plural}',
  /** The button that opens a table's filters on a phone, for a screen reader. */
  filters: 'Filters',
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
  filterAll: 'Any {label}',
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

  // A list or keyvalue field: rows, named as the field is - 'Prices', 'Price 1', 'Add price'.
  noRows: 'No {plural} yet.',
  row: '{Singular} {number}',
  addRow: 'Add {singular}',
  /** A unique field in a list's rows, given a value another row has. */
  alreadyChosen: 'Another row already has this.',

  // A lines field: a list of text, an input each.
  addLine: 'Add',

  // A keyvalue field: rows of a name and its value.
  pairKey: 'Name',
  pairValue: 'Value',
  /** A value whose name was left empty. */
  pairUnnamed: '"{value}" needs a name.',
  /** Two rows of the same name: only one could be saved. */
  pairTwice: '"{key}" is there twice.',

  // A custom field laid out full: the button that opens it over the window, and the one that closes it.
  openEditor: 'Open {label}',
  closeEditor: 'Done',

  // A file on its way straight to storage.
  uploading: 'Uploading…',
  uploadUnfinished: 'Wait for the upload to finish.',
  uploadFailed: 'The upload did not finish. Choose the file again.',

  // A file taken from an address, on a field that says fromUrl.
  fromAddress: 'From an address',
  fileAddress: 'Address of the file',
  fetchAddress: 'Fetch',
  fetchingAddress: 'Fetching…',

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
  /** Over a value an action answers with showOnce, when it gives no title or description of its own. */
  shownOnce: 'Copy this now',
  shownOnceDescription: 'It is not shown again.',
  copyValue: 'Copy {label}',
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

  // Signing in, a panel's auth: the login, sign-up and reset pages.
  signIn: 'Sign in',
  /** Over the login form. */
  signInTitle: 'Sign in',
  signInDescription: 'Welcome back. Sign in to continue.',
  signingIn: 'Signing in…',
  email: 'Email',
  emailPlaceholder: 'Enter your email',
  password: 'Password',
  passwordPlaceholder: 'Enter your password',
  name: 'Name',
  confirmPassword: 'Confirm password',
  rememberMe: 'Remember me',
  forgotPassword: 'Forgot your password?',
  noAccount: "Don't have an account?",
  signUp: 'Sign up',
  haveAccount: 'Already have an account?',
  /** Between the passkey and provider buttons and the form under them. */
  orContinueWith: 'Or continue with email',
  /** On the way in this browser used last. */
  lastUsed: 'Last used',
  /** An OAuth provider's button: {provider} is its name, Google. */
  continueWith: 'Continue with {provider}',
  signInWithPasskey: 'Sign in with a passkey',
  passkeyFailed: 'That passkey could not sign you in.',
  passkeysUnsupported: 'This browser cannot use passkeys.',
  /** Back from a provider: the visitor said no there. */
  oauthCancelled: 'Signing in was cancelled.',
  /** Back from a provider whose account is not the one this email signs in with. */
  oauthNotLinked: 'That account is not linked to this sign-in. Sign in the way you did before.',
  /** Back from a provider with an email no account has, where sign-up is off. */
  oauthSignUpClosed: 'No account uses that email, and new accounts cannot be made here.',
  /** Back from a provider that shared no email address. */
  oauthNoEmail: 'That provider did not share an email address.',
  /** Back from a provider with any other error. */
  oauthFailed: 'Signing in with that provider did not work. Try again.',
  wrongCredentials: 'These credentials do not match our records.',
  emailNotVerified: 'Verify your email first: we sent you a link.',
  /** Someone an admin banned, once their password or passkey was right. */
  accountSuspended: 'This account has been suspended.',
  register: 'Create an account',
  registerDescription: 'Fill in your details to get started.',
  registerSubmit: 'Create account',
  registering: 'Creating…',
  emailTaken: 'An account with this email already exists.',
  invalidEmail: 'Enter a valid email address.',
  required: 'This field is required.',
  passwordTooShort: 'The password is too short.',
  passwordTooLong: 'The password is too long.',
  passwordsDiffer: 'The passwords do not match.',
  verifyEmailSent: 'Check your email for a link to verify your account.',
  forgotPasswordTitle: 'Reset your password',
  forgotPasswordDescription: "Enter your email and we'll send you a link to reset it.",
  sendResetLink: 'Send link',
  resetLinkSent: 'If that email has an account, a link to reset its password is on its way.',
  newPassword: 'New password',
  resetPasswordDescription: 'Choose a new password.',
  resetPasswordSubmit: 'Reset password',
  resetLinkInvalid: 'This link has expired or was already used. Ask for a new one.',
  passwordWasReset: 'Your password was reset. Sign in with it.',
  backToSignIn: 'Back to sign in',
  twoFactorTitle: 'Two-factor authentication',
  twoFactorDescription: 'Enter the code from your authenticator app.',
  recoveryDescription: 'Enter one of your recovery codes.',
  code: 'Code',
  recoveryCode: 'Recovery code',
  verify: 'Verify',
  verifying: 'Verifying…',
  useRecoveryCode: 'Use a recovery code',
  useAuthenticator: 'Use your authenticator app',
  trustDevice: 'Trust this device for 30 days',
  wrongCode: 'That code is not right.',
  twoFactorExpired: 'This sign-in has expired. Sign in again.',

  // The security page: two-factor and passkeys, for the signed-in visitor.
  security: 'Security',
  securityDescription: 'Two-factor authentication and passkeys.',
  twoFactorIsOn: 'On. Signing in asks for a code from your authenticator app.',
  twoFactorIsOff: 'Off. Add a code from an authenticator app to your password.',
  turnOn: 'Turn on',
  turnOff: 'Turn off',
  currentPassword: 'Your password',
  scanSetup: 'Add this account to your authenticator app: open the link on your phone, or type the key in.',
  setupKey: 'Setup key',
  openInApp: 'Open in authenticator app',
  recoveryCodes: 'Recovery codes',
  recoveryCodesHelp: 'Keep these somewhere safe. Each signs you in once if you lose your phone.',
  confirmSetup: 'Enter a code from the app to finish.',
  twoFactorTurnedOn: 'Two-factor authentication is on.',
  twoFactorTurnedOff: 'Two-factor authentication is off.',
  passkeys: 'Passkeys',
  passkeysDescription: 'Sign in with your fingerprint, face or screen lock instead of a password.',
  noPasskeys: 'No passkeys yet.',
  addPasskey: 'Add a passkey',
  adding: 'Adding…',
  passkeyAdded: 'Passkey added.',
  passkeyRemoved: 'Passkey removed.',
  /** What a passkey with no name of its own is listed as. */
  passkeyUnnamed: 'Passkey',
  passkeyNotAdded: 'The passkey was not added.',
  signInAgain: 'Sign in again to change this: it has been a while since you did.',

  // Before an action with confirmIdentity: the dialog, and what a form says without one.
  identityNeeded: "Confirm it's you to do this. Signing in again does.",
  identityTitle: "Confirm it's you",
  identityWithPassword: 'Enter your password to go on.',
  identityWithPasskey: 'Use your passkey to go on.',
  identityWithSignIn: 'Sign in again to go on. You come back to this page.',
  identityConfirm: 'Confirm',
  identityConfirming: 'Confirming…',
  usePasskey: 'Use a passkey',
  passkeyNotConfirmed: 'That passkey could not confirm it is you.',

  // The profile page: the signed-in visitor's own name, email and password.
  profile: 'Profile',
  profileDescription: 'Your name, how you sign in and where.',
  profileDetails: 'Your details',
  profileDetailsDescription: 'How you are shown to the people you work with.',
  profileSaved: 'Profile saved.',
  /** Said the same when another account has the email, so the form cannot be used to find out. */
  emailChangeAsked: 'Profile saved. If the new email needs confirming, a link is on its way.',
  emailNotYours: 'You sign in with this. Ask an admin to change it.',
  changePassword: 'Change password',
  changePasswordDescription: 'You stay signed in here, and are signed out everywhere else.',
  passwordChanged: 'Your password was changed.',
  devices: 'Where you are signed in',
  devicesDescription: 'Sign out any you do not recognise, then change your password.',
  device: '{browser} on {system}',
  /** A sign-in made with something that did not say what it was. */
  unknownDevice: 'Unknown device',
  thisDevice: 'This device',
  lastUsedOn: 'Last used {date}',
  signOutDevice: 'Sign out {device}',
  signOutOthers: 'Sign out everywhere else',
  deviceSignedOut: 'Signed out of that device.',
  otherDevicesSignedOut: 'Signed out everywhere else.',

  // The team page: who is in it, and who is invited.
  team: 'Team',
  teamDescription: 'Who can use {team}, and what each of them may do.',
  members: 'Members',
  membersShown: 'The first {count} of {total}.',
  you: 'You',
  role: 'Role',
  roleOf: 'Role of {name}',
  chooseRole: 'Choose a role you may give.',
  roleChanged: '{name} is now {role}.',
  removeMember: 'Remove {name}',
  confirmRemoveMember: 'Remove {name}?',
  confirmRemoveMemberDescription: 'They lose access now. What they made stays.',
  memberRemoved: '{name} was removed.',
  memberGone: 'They are no longer in this team.',
  leaveTeam: 'Leave',
  confirmLeaveTeam: 'Leave {team}?',
  confirmLeaveTeamDescription: 'You lose access now. To come back, someone has to invite you.',
  teamLeft: 'You left {team}.',
  onlyOwner: 'A team needs an owner. Make someone else one first.',
  teamFull: 'This team has as many members as it may.',
  inviteMember: 'Invite someone',
  inviteMemberDescription: 'They join once they open the link and sign in with this email.',
  sendInvitation: 'Send invitation',
  alreadyInTeam: 'They are in the team already.',
  alreadyInvited: 'They are invited already. Resend it below.',
  invitationLimit: 'Too many invitations are waiting for an answer. Cancel one first.',
  invitationSent: '{email} is invited.',
  invitations: 'Invitations',
  invitationsDescription: 'Sent, and not answered yet.',
  invitationExpires: 'Expires {date}',
  invitationExpired: 'Expired {date}',
  invitationCancelled: 'The invitation to {email} was cancelled.',
  resend: 'Resend',
  resendTo: 'Resend the invitation to {email}',
  cancelInvitationTo: 'Cancel the invitation to {email}',
  copyLink: 'Copy link',
  copied: 'Copied',
  copyLinkFor: 'Copy the invitation link for {email}',

  // An invitation, opened from its link.
  invitationTitle: 'Join {team}',
  invitationDescription: '{inviter} invited you, as {role}. You are signed in as {email}.',
  acceptInvitation: 'Accept invitation',
  declineInvitation: 'Decline',
  invitationDeclined: 'You declined the invitation.',
  teamJoined: 'You are in {team}.',
  invitationOther: 'This invitation is for someone else',
  invitationOtherDescription: 'You are signed in as {email}. Sign in with the email it was sent to.',
  useAnotherAccount: 'Use another account',
  invitationUnverified: 'Confirm your email first',
  invitationUnverifiedDescription: 'Open the link we sent to {email}, then this invitation again.',
  invitationGone: 'This invitation is no longer open',
  invitationGoneDescription: 'It was answered or cancelled, or it expired. Ask whoever sent it for another.',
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

/**
 * A label as it reads inside a sentence: 'Order lines' is 'order lines', and
 * 'API keys' stays 'API keys', since a word with a capital past its first
 * letter is written that way on purpose.
 */
export function lowered(label: string): string {
  return label.replace(/\S+/g, (word) => (/^.+\p{Lu}/u.test(word) ? word : word.toLowerCase()))
}

/** One of what a label names: 'Categories' is 'Category'. A guess at English, so whatever is asked for one can be told it. */
export function singularOf(plural: string): string {
  return plural
    .replace(/ies$/, 'y')
    .replace(/(ch|sh|ss|x)es$/, '$1')
    .replace(/([^s])s$/, '$1')
}

/** What a field's rows are called: 'Price' and 'Prices'. */
export const rowNouns = (field: { label: string; singular?: string }) =>
  nouns(field.singular ?? singularOf(field.label), field.label)

/** The four ways a template names a resource, from its two forms. */
export function nouns(
  singular: string,
  plural: string,
): { singular: string; Singular: string; plural: string; Plural: string } {
  return { singular: lowered(singular), Singular: singular, plural: lowered(plural), Plural: plural }
}

/** A count and the noun for it: the singular when the count is one, the label otherwise, lowercased. */
export function counted(count: number, singular: string, plural: string): { count: number; noun: string } {
  return { count, noun: lowered(count === 1 ? singular : plural) }
}

/** English, with what the app gave over it. A key it left out, or gave as something other than a string, stays English. */
export function merged(given: Partial<Messages> | null | undefined): Messages {
  const words: Messages = { ...english }

  for (const [key, value] of Object.entries(given ?? {})) {
    if (key in english && typeof value === 'string') words[key as keyof Messages] = value
  }

  return words
}
