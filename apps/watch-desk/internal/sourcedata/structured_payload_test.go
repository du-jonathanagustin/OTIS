package sourcedata

import "testing"

func TestValidateStructuredPayloadJSON(t *testing.T) {
	cases := []struct {
		name  string
		input string
		valid bool
	}{
		{"empty object", "{}", true},
		{"whitespace and nesting", " \n {\"x\": [1, null]} \t", true},
		{"duplicate keys and number spelling", "{\"n\": 1e+03, \"n\": 2}", true},
		{"array", "[]", false},
		{"string", "\"{}\"", false},
		{"null", "null", false},
		{"number", "42", false},
		{"empty", "  ", false},
		{"truncated object", "{", false},
		{"malformed value", "{\"x\":}", false},
		{"trailing data", "{} {}", false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			err := ValidateStructuredPayloadJSON(tc.input)
			if (err == nil) != tc.valid {
				t.Fatalf("ValidateStructuredPayloadJSON(%q) error = %v, want valid = %v", tc.input, err, tc.valid)
			}
		})
	}
}
