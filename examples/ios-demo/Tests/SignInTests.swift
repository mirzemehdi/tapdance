// Unit test of the sign-in rule: a plain program, so it needs no Xcode project. Run by `test.sh`.
import Foundation

@main
struct SignInTests {
    static var failed = 0

    static func check<T: Equatable>(_ what: String, _ expected: T, _ actual: T) {
        if expected == actual { return }
        failed += 1
        FileHandle.standardError.write("FAIL \(what): expected \(expected), got \(actual)\n".data(using: .utf8)!)
    }

    static func main() {
        check("a full email and a password of 4", true, signInAccepts(email: "ada@example.com", password: "abcd"))
        check("a password of 3", false, signInAccepts(email: "ada@example.com", password: "abc"))
        check("an email without @", false, signInAccepts(email: "ada.example.com", password: "secret1"))
        check("empty fields", false, signInAccepts(email: "", password: ""))
        check("the welcome text", "Welcome, ada@example.com", signInMessage(email: "ada@example.com", password: "secret1"))
        check("the refusal text", "Invalid email or password", signInMessage(email: "ada", password: "secret1"))
        if failed > 0 {
            FileHandle.standardError.write("\(failed) failed\n".data(using: .utf8)!)
            exit(1)
        }
        print("6 passed")
    }
}
