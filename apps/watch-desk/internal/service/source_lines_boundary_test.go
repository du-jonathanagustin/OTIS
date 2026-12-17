package service

import (
	"reflect"
	"strconv"
	"testing"
)

func TestSourceLinesEvidenceBoundaries(t *testing.T) {
	if got := sourceLines(nil); got != nil {
		t.Fatalf("sourceLines(nil) = %#v, want nil", got)
	}
	const maxLine = 1<<31 - 1
	input := []int{-1, 0, 1, 2, maxLine}
	if strconv.IntSize > 32 {
		overflow := int64(maxLine) + 1
		input = append(input, int(overflow))
	}
	got := sourceLines(input)
	if got == nil || !reflect.DeepEqual(got.Lines, []int32{1, 2, maxLine}) {
		t.Fatalf("sourceLines(%v) = %#v", input, got)
	}
	if empty := sourceLines([]int{}); empty == nil || len(empty.Lines) != 0 {
		t.Fatalf("sourceLines(empty) = %#v", empty)
	}
}
