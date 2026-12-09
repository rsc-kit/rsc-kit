// The Go half of the example: the functions the pages call, the guards
// middleware.ts names, and the endpoint the renderer posts to.
//
// Nothing here serves a page. The renderer does that, on its own port, and
// forwards any url it does not own back here - so a Go route registered on
// this mux is reachable at the renderer's origin too.
package main

import (
	"cmp"
	"context"
	"flag"
	"log"
	"net/http"
	"os"
	"strings"

	rsckit "github.com/rsc-kit/go"
)

func main() {
	// Loopback by default: the renderer calls over 127.0.0.1, and nothing else
	// has to reach this. A deploy where a proxy sends backend urls straight
	// here (backendPaths) from another machine says so: -addr :8080.
	addr := flag.String("addr", "127.0.0.1:"+cmp.Or(os.Getenv("PORT"), "8080"), "where to listen; RSC_BACKEND in the app's .env")
	manifest := flag.String("manifest", "", "write rsc-host.json here and exit; vite.config.ts runs this as dev and a build start")
	calls := flag.Bool("calls", false, "answer the build's rpc() calls on stdin; the build adds this, from the manifest")
	flag.Parse()

	reg := rsckit.NewRegistry()

	// The build runs this command again with -calls, and stores what rpc()
	// answers the same for everyone. A function that reads the visitor
	// through ctx is left to the request.
	reg.BuildCalls("-calls")

	// What a server component reads: rpc('Orders.recent', 5).
	// Typed: the parameters and the result are written to rsc-host.json, so
	// the page's rpc('Orders.recent', 5) is Order[] and rejects a string.
	reg.Handle("Orders.recent", func(ctx context.Context, limit *int) ([]Order, error) {
		n := 5
		if limit != nil {
			n = *limit
		}

		orders := make([]Order, 0, n)
		for i := 1; i <= n; i++ {
			orders = append(orders, Order{ID: i, Total: i * 1250})
		}

		return orders, nil
	})

	// What the browser calls: a server action, create in server-actions/orders. A
	// form posting to it sends its fields as NewOrder. The form is on the public
	// home page, so anyone may call it: rsckit.Public says so. An action behind a
	// sign-in is rsckit.Guarded(signedIn), its check run before the fields bind.
	reg.HandleAction("Orders.create", func(ctx context.Context, in NewOrder) (Created, error) {
		if strings.TrimSpace(in.Name) == "" {
			return Created{}, rsckit.InvalidField("name", "The name field is required.")
		}

		// The page's orders section is stale now; the answer carries it re-rendered.
		rsckit.Revalidate(ctx, "page")

		return Created{Created: in.Name}, nil
	}, rsckit.Public)

	// The guards app/admin/middleware.ts names.
	//
	// Demo only: "session=valid" is a cookie anyone can type, not a session, and
	// "can" allows the ability for every caller. A real app verifies a signed or
	// stored session here, and asks its own policy whether that user may.
	reg.Middleware("auth", func(ctx context.Context, _ string) error {
		if strings.Contains(rsckit.HeadersFrom(ctx).Get("Cookie"), "session=valid") {
			return nil
		}

		return rsckit.Redirect("/login")
	})
	reg.Middleware("can", func(_ context.Context, ability string) error {
		if ability == "manage-orders" {
			return nil
		}

		return rsckit.Unauthorized("you may not " + ability)
	})

	// Before -manifest: the build adds -calls to the manifest command, so both are set.
	if *calls {
		if err := reg.ServeCalls(os.Stdin, os.Stdout); err != nil {
			log.Fatal(err)
		}

		return
	}

	if *manifest != "" {
		if err := reg.WriteManifest(*manifest); err != nil {
			log.Fatal(err)
		}

		return
	}

	// Only the server needs it: -manifest and -calls are the build's, and
	// answer on a pipe nobody else can reach. Refused rather than defaulted -
	// a fallback written here would be public, and so would every function.
	secret := os.Getenv("RSC_HOST_CALL_SECRET")
	if secret == "" {
		log.Fatal("RSC_HOST_CALL_SECRET is not set. Copy .env.example to .env and set it (openssl rand -base64 32); the renderer sends the same one.")
	}

	callback, err := rsckit.NewCallbackHandler(reg, secret)
	if err != nil {
		log.Fatal(err)
	}

	mux := http.NewServeMux()
	mux.Handle("POST /__rsc/host-call", callback)

	// A url the renderer does not own and forwards here. Reachable at the
	// renderer's origin as well as this one.
	mux.HandleFunc("GET /login", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "text/html")
		_, _ = w.Write([]byte(`<p>Go serves this page. <a href="/admin">Back to admin</a> with a cookie <code>session=valid</code>.</p>`))
	})

	log.Printf("go backend listening on %s", *addr)
	log.Fatal(http.ListenAndServe(*addr, mux))
}

// Order is one row of the orders page.
type Order struct {
	ID    int `json:"id"`
	Total int `json:"total"`
}

// NewOrder is what the order form posts.
type NewOrder struct {
	Name string `json:"name"`
}

// Created is the action's answer.
type Created struct {
	Created string `json:"created"`
}
