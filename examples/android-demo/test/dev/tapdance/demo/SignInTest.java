package dev.tapdance.demo;

/** Unit test of the sign-in rule: plain Java with a main, so it needs no test library. Run by `test.sh`. */
public final class SignInTest {
    private static int failed = 0;

    private static void check(String what, Object expected, Object actual) {
        if (expected.equals(actual)) return;
        failed += 1;
        System.err.println("FAIL " + what + ": expected " + expected + ", got " + actual);
    }

    public static void main(String[] args) {
        check("a full email and a password of 4", true, SignIn.accepts("ada@example.com", "abcd"));
        check("a password of 3", false, SignIn.accepts("ada@example.com", "abc"));
        check("an email without @", false, SignIn.accepts("ada.example.com", "secret1"));
        check("empty fields", false, SignIn.accepts("", ""));
        check("the welcome text", "Welcome, ada@example.com", SignIn.message("ada@example.com", "secret1"));
        check("the refusal text", "Invalid email or password", SignIn.message("ada", "secret1"));
        if (failed > 0) {
            System.err.println(failed + " failed");
            System.exit(1);
        }
        System.out.println("6 passed");
    }
}
