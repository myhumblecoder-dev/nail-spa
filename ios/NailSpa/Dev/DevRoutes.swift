// Dev-only API paths (architecture §14.3). This folder is excluded from
// Release builds in project.yml, and `#if DEBUG` is the second guard, so a
// store build can never call a dev route even if the server mistakenly served
// one. ios/scripts/check-dev-sources.sh fails CI if "/api/dev" appears in any
// Swift file outside NailSpa/Dev/.
#if DEBUG
enum DevRoutes {
    static let personas = "/api/dev/personas"
    static let signIn = "/api/dev/signin"
    static let clock = "/api/dev/clock"
}
#endif
