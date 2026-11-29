import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";

const signup = process.env.COGNELLE_E2E_PUBLIC_SIGNUP;

test("a visitor can create a personal workspace and sign in again", async ({ page }) => {
  test.skip(signup !== "true", "Requires a disposable instance with public sign-up enabled.");
  const email = `signup-${randomUUID()}@cognelle.test`;
  const password = randomUUID();
  await page.goto("/login");
  await page.getByRole("link", { name: "Create an account" }).click();
  await expect(page.getByRole("heading", { name: "Create an account" })).toBeVisible();
  await page.getByLabel("Name", { exact: true }).fill("Cognelle test visitor");
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Create account", exact: true }).click();
  await expect(page).toHaveURL(/\/w\/[0-9a-f-]+\/chat/);
  await expect(page.getByRole("heading", { name: "What are you curious about?" })).toBeVisible();
  const workspaceUrl = page.url();

  await page.context().clearCookies();
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(workspaceUrl);
});

test("private installations close both sign-up entry points", async ({ page }) => {
  test.skip(signup !== "false", "Requires a disposable instance with public sign-up disabled.");
  await page.goto("/login");
  await expect(page.getByRole("link", { name: "Create an account" })).toHaveCount(0);
  const signupPage = await page.request.get("/signup");
  expect(signupPage.status()).toBe(404);
  const origin = new URL(page.url()).origin;
  const response = await page.request.post("/api/auth/sign-up/email", {
    headers: { origin },
    data: { name: "Cognelle test visitor", email: `signup-${randomUUID()}@cognelle.test`, password: randomUUID() },
  });
  expect(response.status()).toBe(400);
  expect(await response.json()).toMatchObject({ code: "EMAIL_PASSWORD_SIGN_UP_DISABLED" });
});
