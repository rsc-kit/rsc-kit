import type { AdminTheme } from '../admin/theme.js'
import type { FormsTheme } from '../forms/theme.js'
import { PanelBreadcrumbs } from './breadcrumbs.js'
import { PanelNav } from './nav.js'
import { BlueprintForm } from './public-form.js'
import { Invitation, Team } from './team.js'
import { PasswordReset, Profile, Security, SignIn, SignInPage, SignUp, TwoFactorChallenge } from './auth.js'
import { ConfirmIdentity } from './confirm-identity.js'
import {
  Bare,
  BareProviders,
  Brand,
  Cell,
  Dashboard,
  Form,
  RecordButtons,
  Related,
  ListTable,
  View,
  IndexButtons,
  Loading,
  Page,
  Plugins,
  Shell,
} from './pages.js'
import { ProviderIcon } from './provider-icons.js'
import { TenantSwitcher } from './tenant-switcher.js'
import { UserMenu } from './user-menu.js'

export { PressMessages, useMessages } from './messages.js'
export { BareProviders, ListTable, ProviderIcon }
export { FormSummary } from './form-summary.js'
export { useBrowserCheck } from './browser-check.js'

/**
 * Panels and blueprints' forms drawn with shadcn/ui: its sidebar layout, data table, fields and
 * cards, in the app's own theme variables, so it follows the app's colours,
 * radius, fonts and dark mode. Its classes reach the app's stylesheet through
 *
 *     @import "@rsc-kit/press/shadcn.css";
 */
export const shadcn: AdminTheme & FormsTheme = {
  Shell,
  Bare,
  Brand,
  TenantSwitcher,
  Nav: PanelNav,
  Breadcrumbs: PanelBreadcrumbs,
  UserMenu,
  Page,
  Dashboard,
  IndexButtons,
  Table: ListTable,
  Form,
  RecordButtons,
  Related,
  View,
  Plugins,
  Cell,
  Loading,
  BlueprintForm,
  SignInPage,
  SignIn,
  TwoFactorChallenge,
  ConfirmIdentity,
  SignUp,
  PasswordReset,
  ProviderIcon,
  Security,
  Profile,
  Team,
  Invitation,
}
