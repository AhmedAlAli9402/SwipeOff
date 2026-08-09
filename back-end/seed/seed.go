package main

import (
	"bufio"
	"context"
	"flag"
	"fmt"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/joho/godotenv"
	"log"
	"os"
	"path/filepath"
	"strings"
)

func loadEnv() error {
	// Try to load .env file if present
	if _, err := os.Stat(".env"); err == nil {
		return godotenv.Load()
	}
	return nil
}
func main() {
	var sqlFile string
	flag.StringVar(&sqlFile, "file", "", "Path to the seed SQL file (defaults to seeds/restaurants.sql)")
	flag.Parse()

	if sqlFile == "" {
		cwd, err := os.Getwd()
		if err != nil {
			log.Fatalf("resolve working directory: %v", err)
		}
		candidates := []string{
			filepath.Join(cwd, "seeds", "restaurants.sql"),
			filepath.Join(cwd, "../seeds", "restaurants.sql"),
		}
		for _, cand := range candidates {
			if info, err := os.Stat(cand); err == nil && !info.IsDir() {
				sqlFile = cand
				break
			}
		}
		if sqlFile == "" {
			log.Fatal("could not locate seeds/restaurants.sql automatically; pass -file to specify the path")
		}
	}
	dbUser := os.Getenv("POSTGRES_USER")
	fmt.Printf("Using DB User: %s\n", dbUser)
	sqlFile = filepath.Clean(sqlFile)

	if _, err := os.Stat(sqlFile); err != nil {
		log.Fatalf("seed file %q not accessible: %v", sqlFile, err)
	}
	if err := loadEnv(); err != nil {
		log.Println("Warning: .env file not loaded:", err)
	}
	pgURL := os.Getenv("DATABASE_URL")
	if pgURL == "" {
		log.Fatal("DATABASE_URL is required (e.g., postgres://user:pass@localhost:5432/leftorright?sslmode=disable)")
	}

	ctx := context.Background()
	pool, err := pgxpool.New(ctx, pgURL)
	if err != nil {
		log.Fatalf("connect database: %v", err)
	}
	defer pool.Close()

	statements, err := readStatements(sqlFile)
	if err != nil {
		log.Fatalf("read statements: %v", err)
	}

	for i, stmt := range statements {
		if _, err := pool.Exec(ctx, stmt); err != nil {
			log.Fatalf("exec statement %d: %v\nSQL: %s", i+1, err, stmt)
		}
		fmt.Printf("Executed statement %d\n", i+1)
	}

	fmt.Printf("Seeding complete (%d statements).\n", len(statements))
}

func readStatements(path string) ([]string, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()

	scanner := bufio.NewScanner(f)
	var builder strings.Builder
	var statements []string

	for scanner.Scan() {
		line := scanner.Text()
		trimmed := strings.TrimSpace(line)

		if trimmed == "" || strings.HasPrefix(trimmed, "--") {
			continue
		}

		builder.WriteString(line)
		if !strings.HasSuffix(line, "\n") {
			builder.WriteString("\n")
		}

		if strings.HasSuffix(trimmed, ";") {
			stmt := strings.TrimSpace(builder.String())
			if stmt != "" {
				statements = append(statements, stmt)
			}
			builder.Reset()
		}
	}

	if err := scanner.Err(); err != nil {
		return nil, err
	}

	return statements, nil
}
