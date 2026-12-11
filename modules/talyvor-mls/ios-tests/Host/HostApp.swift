import SwiftUI

// The app the module's tests run inside, so the Keychain answers as it does in Talyvor.
@main
struct HostApp: App {
  var body: some Scene {
    WindowGroup { Text("Talyvor MLS tests") }
  }
}
