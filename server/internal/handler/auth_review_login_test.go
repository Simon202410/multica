package handler

import (
	"errors"
	"net/http"
	"testing"

	"github.com/multica-ai/multica/server/internal/service"
)

// The review login shortcut exists so a store reviewer can sign in with a
// fixed code against production. It must stay scoped to the listed addresses
// and never apply when the fixed code is unconfigured.

func TestVerifyCodeAcceptsReviewCodeForListedEmailInProduction(t *testing.T) {
	t.Setenv("APP_ENV", "production")
	t.Setenv(devVerificationCodeEnv, "")
	t.Setenv(reviewLoginCodeEnv, "246810")
	t.Setenv(reviewLoginEmailsEnv, " Review-Test@multica.ai , second@multica.ai ")

	const email = "review-test@multica.ai"
	cleanupVerificationTestEmail(t, email)
	createVerificationCodeForTest(t, email, "123456")

	w := postAuthJSON(testHandler.VerifyCode, "/auth/verify-code", map[string]string{
		"email": email,
		"code":  "246810",
	})
	if w.Code != http.StatusOK {
		t.Fatalf("VerifyCode (listed review email): expected 200, got %d: %s", w.Code, w.Body.String())
	}
}

func TestVerifyCodeRejectsReviewCodeForUnlistedEmailInProduction(t *testing.T) {
	t.Setenv("APP_ENV", "production")
	t.Setenv(devVerificationCodeEnv, "")
	t.Setenv(reviewLoginCodeEnv, "246810")
	t.Setenv(reviewLoginEmailsEnv, "review-test@multica.ai")

	const email = "not-a-review-account@multica.ai"
	cleanupVerificationTestEmail(t, email)
	createVerificationCodeForTest(t, email, "123456")

	w := postAuthJSON(testHandler.VerifyCode, "/auth/verify-code", map[string]string{
		"email": email,
		"code":  "246810",
	})
	if w.Code != http.StatusBadRequest {
		t.Fatalf("VerifyCode (unlisted email): expected 400, got %d: %s", w.Code, w.Body.String())
	}
}

func TestVerifyCodeRejectsWrongReviewCodeForListedEmail(t *testing.T) {
	t.Setenv("APP_ENV", "production")
	t.Setenv(devVerificationCodeEnv, "")
	t.Setenv(reviewLoginCodeEnv, "246810")
	t.Setenv(reviewLoginEmailsEnv, "review-test@multica.ai")

	const email = "review-test@multica.ai"
	cleanupVerificationTestEmail(t, email)
	createVerificationCodeForTest(t, email, "123456")

	w := postAuthJSON(testHandler.VerifyCode, "/auth/verify-code", map[string]string{
		"email": email,
		"code":  "111111",
	})
	if w.Code != http.StatusBadRequest {
		t.Fatalf("VerifyCode (wrong review code): expected 400, got %d: %s", w.Code, w.Body.String())
	}
}

func TestVerifyCodeRejectsReviewCodeWithoutConfiguredEmailList(t *testing.T) {
	t.Setenv("APP_ENV", "production")
	t.Setenv(devVerificationCodeEnv, "")
	t.Setenv(reviewLoginCodeEnv, "246810")
	t.Setenv(reviewLoginEmailsEnv, "")

	const email = "review-test@multica.ai"
	cleanupVerificationTestEmail(t, email)
	createVerificationCodeForTest(t, email, "123456")

	w := postAuthJSON(testHandler.VerifyCode, "/auth/verify-code", map[string]string{
		"email": email,
		"code":  "246810",
	})
	if w.Code != http.StatusBadRequest {
		t.Fatalf("VerifyCode (no review email list): expected 400, got %d: %s", w.Code, w.Body.String())
	}
}

// A reviewer logs in with the fixed code, so the email step must not fail them
// when delivery itself breaks. Only listed addresses get that tolerance.
func TestSendCodeContinuesWithoutDeliveryForReviewAccount(t *testing.T) {
	t.Setenv("APP_ENV", "production")
	t.Setenv(devVerificationCodeEnv, "")
	t.Setenv(reviewLoginCodeEnv, "246810")

	h := *testHandler
	emailSvc := service.NewEmailService()
	emailSvc.SetVerificationCodeSender(func(string, string) error {
		return errors.New("smtp unavailable")
	})
	h.EmailService = emailSvc

	const listedEmail = "review-send-failure@multica.ai"
	cleanupVerificationTestEmail(t, listedEmail)
	t.Setenv(reviewLoginEmailsEnv, listedEmail)

	w := postAuthJSON(h.SendCode, "/auth/send-code", map[string]string{"email": listedEmail})
	if w.Code != http.StatusOK {
		t.Fatalf("SendCode (review account): expected 200, got %d: %s", w.Code, w.Body.String())
	}

	const otherEmail = "not-a-review-account-send@multica.ai"
	cleanupVerificationTestEmail(t, otherEmail)

	w = postAuthJSON(h.SendCode, "/auth/send-code", map[string]string{"email": otherEmail})
	if w.Code != http.StatusInternalServerError {
		t.Fatalf("SendCode (non-review account): expected 500, got %d: %s", w.Code, w.Body.String())
	}
}
