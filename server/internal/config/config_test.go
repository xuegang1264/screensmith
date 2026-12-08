package config

import "testing"

func TestEndpointValidation(t *testing.T) {
	for _, s := range []string{"https://minio.example.com:9082", "http://10.30.11.126:9000"} {
		if _, err := Endpoint(s); err != nil {
			t.Fatal(err)
		}
	}
	for _, s := range []string{"file:///tmp/image", "https://minio.example.com/minio/ui/login", "https://user:secret@example.com", "https://example.com?token=abc"} {
		if _, err := Endpoint(s); err == nil {
			t.Fatalf("invalid endpoint accepted: %s", s)
		}
	}
}
