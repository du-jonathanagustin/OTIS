package arkcompat_test

import (
	"testing"

	"github.com/defenseunicorns/ark/framework/go/pkg/textclean"
)

func TestStripHTML(t *testing.T) {
	cases := []struct{ name, input, want string }{
		{"empty", "", ""},
		{"plain whitespace", "  alpha \n beta\tgamma  ", "alpha beta gamma"},
		{"tags and entities", "<p>One &amp; two&nbsp;three</p><p>Four</p>", "One & two three Four"},
		{"escaped markup remains text", "&lt;b&gt;literal&lt;/b&gt;", "<b>literal</b>"},
		{"script and style removed", "before<script>secret()</script><style>bad{}</style>after", "before after"},
		{"CDATA is unwrapped before stripping", "<![CDATA[<b>inside</b>]]>", "inside"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := textclean.StripHTML(tc.input); got != tc.want {
				t.Errorf("textclean.StripHTML(%q) = %q, want %q", tc.input, got, tc.want)
			}
		})
	}
}

func TestStripHTMLBlock(t *testing.T) {
	cases := []struct{ name, input, want string }{
		{"empty", "", ""},
		{"paragraphs", "<p>Alpha<br>beta</p><p>Gamma &amp; delta</p>", "Alpha beta\n\nGamma & delta"},
		{"empty blocks dropped", "<p></p><div> one </div><div> </div><p>two</p>", "one\n\ntwo"},
		{"scripts do not leak", "<p>before<script>secret()</script>after</p><p>next</p>", "before after\n\nnext"},
		{"escaped markup remains text", "<p>&lt;i&gt;text&lt;/i&gt;</p>", "<i>text</i>"},
		{"double breaks", "one<br><br>two", "one\n\ntwo"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := textclean.StripHTMLBlock(tc.input); got != tc.want {
				t.Errorf("textclean.StripHTMLBlock(%q) = %q, want %q", tc.input, got, tc.want)
			}
		})
	}
}
