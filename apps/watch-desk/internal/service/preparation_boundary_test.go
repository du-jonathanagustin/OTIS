package service

import (
	"strings"
	"testing"
)

func TestPreparationObjectBoundaries(t *testing.T) {
	atLimit := `{"x":"` + strings.Repeat("a", 16376) + `"}`
	if len(atLimit) != 16384 {
		t.Fatalf("fixture length = %d", len(atLimit))
	}
	cases := []struct {
		name, raw string
		wantErr   bool
	}{
		{"empty object", `{}`, false},
		{"at byte limit", atLimit, false},
		{"over byte limit", `{"x":"` + strings.Repeat("a", 16377) + `"}`, true},
		{"invalid UTF-8", `{"x":"` + string([]byte{0xff}) + `"}`, true},
		{"array", `[]`, true},
		{"empty input", "", true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			err := validatePreparationObject(tc.raw)
			if (err != nil) != tc.wantErr {
				t.Errorf("validatePreparationObject() error = %v, wantErr %v", err, tc.wantErr)
			}
		})
	}
}

func TestPreparationFieldBoundaries(t *testing.T) {
	cases := []struct {
		name, outgoing string
		wantErr        bool
	}{
		{"at rune limit", strings.Repeat("é", 30), false},
		{"over rune limit", strings.Repeat("é", 31), true},
		{"leading control", "\x00ABC", true},
		{"later control", "A\x00BC", true},
		{"ordinary", "ABC", false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			err := validatePreparationBounds(preparationFields{Outgoing: tc.outgoing}, false)
			if (err != nil) != tc.wantErr {
				t.Errorf("validatePreparationBounds() error = %v, wantErr %v", err, tc.wantErr)
			}
		})
	}
}

func TestPreparationFormatMinimumTypeAndLetterEndpoints(t *testing.T) {
	for _, letter := range []string{"A", "Z"} {
		t.Run(letter, func(t *testing.T) {
			f := samplePreparation()
			f.Letter = letter
			f.Type = "AB"
			got, err := formatPreparation(f)
			if err != nil || !strings.Contains(got, "REF/"+letter+"/AB/") {
				t.Errorf("formatPreparation() = %q, %v", got, err)
			}
		})
	}
}
