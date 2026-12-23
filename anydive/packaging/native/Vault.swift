import Foundation
import Security

// Called inside the signed main process. Use the login keychain's default
// application access controls and a local (non-synchronizable) generic item.
// A denial, a locked keychain or an invalid item must never replace a key.
@_cdecl("anydive_local_vault")
public func localVault(_ destination: UnsafeMutablePointer<UInt8>?, _ capacity: Int32) -> OSStatus {
    guard let destination, capacity == 32 else { return errSecParam }
    let identity: [CFString: Any] = [
        kSecClass: kSecClassGenericPassword,
        kSecAttrService: "app.anydive.desktop.local-vault.v1",
        kSecAttrAccount: "AnyDive"
    ]
    var query = identity
    query[kSecMatchLimit] = kSecMatchLimitOne
    query[kSecReturnData] = true
    var found: CFTypeRef?
    let result = SecItemCopyMatching(query as CFDictionary, &found)
    if result == errSecSuccess {
        guard let bytes = found as? Data, bytes.count == 32 else { return errSecDecode }
        bytes.copyBytes(to: destination, count: 32)
        return errSecSuccess
    }
    guard result == errSecItemNotFound else { return result }
    let status = SecRandomCopyBytes(kSecRandomDefault, 32, destination)
    guard status == errSecSuccess else { return status }
    var entry = identity
    entry[kSecAttrLabel] = "AnyDive Local Storage"
    entry[kSecValueData] = Data(bytes: destination, count: 32)
    return SecItemAdd(entry as CFDictionary, nil)
}
