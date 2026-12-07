import { shell, systemPreferences } from 'electron'

// Is TypeLink allowed to type for the user? (macOS "Accessibility" permission)
export const hasAccessibility = (): boolean => {
  // Test switch: TYPELINK_FAKE_NO_ACCESS=1 npm run dev  shows the permission screen
  if (process.env.TYPELINK_FAKE_NO_ACCESS === '1') return false
  return process.platform !== 'darwin' || systemPreferences.isTrustedAccessibilityClient(false)
}

// Shows macOS's own permission dialog, which also adds the app to the Accessibility list
export const requestAccessibility = (): boolean =>
  process.platform !== 'darwin' || systemPreferences.isTrustedAccessibilityClient(true)

export const openAccessibilitySettings = (): void => {
  void shell.openExternal(
    'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility'
  )
}