export function onboardingCopy(accountKind?: "oidc" | "development") {
  return {
    title: "Enter the universe",
    description:
      accountKind === "development"
        ? "Create a persistent development character in the shared system."
        : "Name your character. You play it in the same system as everybody else.",
    action: "Enter universe",
    identity:
      accountKind === "oidc"
        ? "Saved to your Dastari account. Your character and belongings stay with you."
        : accountKind === "development"
          ? "Development identity on this browser. It is separate from a Dastari account."
          : "Your character and belongings are saved to the connected identity.",
  };
}
