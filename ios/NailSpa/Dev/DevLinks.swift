// The Simulator's stand-in for universal links (architecture §14.6). In
// NailSpa/Dev/, which Release does not compile, and inside `#if DEBUG`
// (ADR 0058).
#if DEBUG
enum DevLinks {
    /// `nailspa://<route>` works like `https://<domain>/<route>`. Registered
    /// only in the Debug Info.plist (scripts/debug-plist.sh), and only Debug
    /// hands it to the Router, so a store build knows nothing of it.
    static let scheme = "nailspa"
}
#endif
