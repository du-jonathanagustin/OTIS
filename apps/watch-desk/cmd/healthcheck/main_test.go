package main

import (
	"errors"
	"io"
	"net/http"
	"strings"
	"testing"
)

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) {
	return f(r)
}

type trackingBody struct {
	io.Reader
	closed bool
}

func (b *trackingBody) Close() error {
	b.closed = true
	return nil
}

func TestHealthy(t *testing.T) {
	cases := []struct {
		name           string
		status         int
		body           string
		transportError bool
		want           bool
	}{
		{"healthy", http.StatusOK, `{"status":"healthy"}`, false, true},
		{"bad status", http.StatusServiceUnavailable, `{"status":"healthy"}`, false, false},
		{"unhealthy", http.StatusOK, `{"status":"unhealthy"}`, false, false},
		{"missing status", http.StatusOK, `{}`, false, false},
		{"invalid JSON", http.StatusOK, `{"status":`, false, false},
		{"body over limit", http.StatusOK, `{"padding":"` + strings.Repeat("x", 8192) + `","status":"healthy"}`, false, false},
		{"transport error", 0, "", true, false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			body := &trackingBody{Reader: strings.NewReader(tc.body)}
			called := false
			client := &http.Client{Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
				called = true
				if r.Method != http.MethodGet || r.URL.String() != "http://health.test/api/health" {
					t.Errorf("unexpected request: %s %s", r.Method, r.URL)
				}
				if tc.transportError {
					return nil, errors.New("offline")
				}
				return &http.Response{StatusCode: tc.status, Body: body, Header: make(http.Header), Request: r}, nil
			})}
			got := healthy(client, "http://health.test/api/health")
			if !called || got != tc.want {
				t.Errorf("healthy() = %v, called = %v; want %v and called", got, called, tc.want)
			}
			if !tc.transportError && !body.closed {
				t.Error("response body was not closed")
			}
		})
	}
}
