package daemon

import (
	"context"
	"log/slog"
	"sync/atomic"
	"testing"
	"time"

	"github.com/multica-ai/multica/server/pkg/agent"
)

func TestIdleWatchdogAttemptsRecoveryBeforeForceStop(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	started := time.Now()
	var last atomic.Int64
	var fired atomic.Bool
	var threshold atomic.Int64
	var recoveries atomic.Int32
	stop := make(chan struct{})

	go new(Daemon).runIdleWatchdogWithRecovery(
		ctx, 40*time.Millisecond, 40*time.Millisecond, &last, nil, func() int32 { return 0 },
		&fired, &threshold, func() { close(stop); cancel() }, make(chan agent.Message), nil, nil,
		func() bool { recoveries.Add(1); return true }, slog.Default(),
		func() time.Duration { return time.Since(started) },
	)

	select {
	case <-stop:
	case <-time.After(500 * time.Millisecond):
		t.Fatal("idle watchdog did not force-stop after recovery attempt")
	}
	if got := recoveries.Load(); got != 1 {
		t.Fatalf("recovery attempts = %d, want 1", got)
	}
	if !fired.Load() {
		t.Fatal("watchdog did not fire after recovery")
	}
	if threshold.Load() <= 0 {
		t.Fatal("watchdog threshold was not recorded")
	}
}
