package dev.tapdance.demo;

/** The sign-in rule, apart from the screen so `test.sh` can run it without a device. */
final class SignIn {
    private SignIn() {}

    /** An email holds an "@" and a password has four characters or more. */
    static boolean accepts(String email, String password) {
        return email.contains("@") && password.length() >= 4;
    }

    /** The text the screen shows after a tap on "Sign in". */
    static String message(String email, String password) {
        return accepts(email, password) ? "Welcome, " + email : "Invalid email or password";
    }
}
