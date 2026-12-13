// The sign-in rule, apart from the screen so `test.sh` can run it without a simulator.

/// An email holds an "@" and a password has four characters or more.
func signInAccepts(email: String, password: String) -> Bool {
    email.contains("@") && password.count >= 4
}

/// The text the screen shows after a tap on "Sign in".
func signInMessage(email: String, password: String) -> String {
    signInAccepts(email: email, password: password) ? "Welcome, \(email)" : "Invalid email or password"
}
