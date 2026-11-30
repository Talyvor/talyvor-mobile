// B61.161 — what the person gave at the door's Sign up (the web's holdSignupName, suite B61.160): their name and the email
// its code proved, with the phone number, kept in memory only until sign-up's steps, which start "Your name" with the
// name, and the identity check, which starts with all three.

export interface SignupHeld {
  name: string
  email: string
  phone: string
}

let held: SignupHeld = { name: '', email: '', phone: '' }

export const holdSignup = (h: SignupHeld) => void (held = h)
export const signupHeld = (): SignupHeld => held
