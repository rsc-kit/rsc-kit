# Results

rsc-kit 0.76.0 on 2026-12-27, each server run twice. `README.md` has the mean of the two.

## First run

| server | page | req/s | TTFB p50 ms | TTFB p99 ms | whole p50 ms | html kB gz | js kB gz (files) | RSS idle MB | RSS peak MB | CPU ms / 1k req |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Next 16 (next start, Node) | `/static` | 4,099 | 8.2 | 14.6 | 11.5 | 3.1 | 173.1 (6) | 304 | 461 | 461 |
| Next 16 (next start, Node) | `/dynamic` | 615 | 10.9 | 41.3 | 73.9 | 3.6 | 173.1 (6) | 304 | 525 | 2358 |
| Next 16 (next start, Node) | `/dynamic-ppr` | 872 | 13.4 | 34.4 | 55.6 | 3.7 | 173.1 (6) | 304 | 499 | 1829 |
| TanStack Start (Nitro, Node) | `/static` | 6,082 | 7.1 | 16.6 | 7.1 | 1.6 | 110.3 (3) | 99 | 336 | 213 |
| TanStack Start (Nitro, Node) | `/dynamic` | 5,359 | 7.5 | 32.0 | 7.5 | 1.7 | 110.4 (3) | 99 | 303 | 215 |
| TanStack Start (Nitro, Node) | `/dynamic-ppr` | 5,545 | 7.5 | 26.4 | 7.6 | 1.7 | 110.4 (3) | 99 | 283 | 211 |
| rsc-kit (Nitro, Node) | `/static` | 23,626 | 1.8 | 5.3 | 1.8 | 0.8 | 0.0 (0) | 95 | 199 | 42 |
| rsc-kit (Nitro, Node) | `/dynamic` | 1,977 | 15.7 | 31.4 | 23.3 | 3.8 | 87.9 (10) | 95 | 329 | 792 |
| rsc-kit (Nitro, Node) | `/dynamic-ppr` | 2,409 | 12.5 | 44.9 | 19.1 | 3.8 | 87.7 (9) | 95 | 322 | 627 |
| rsc-kit, gzip off (Node) | `/static` | 16,167 | 2.4 | 12.1 | 2.4 | 0.8 | 0.0 (0) | 91 | 167 | 58 |
| rsc-kit, gzip off (Node) | `/dynamic` | 2,119 | 10.1 | 47.8 | 20.0 | 3.8 | 87.9 (10) | 91 | 217 | 505 |
| rsc-kit, gzip off (Node) | `/dynamic-ppr` | 2,972 | 7.4 | 29.1 | 15.0 | 3.8 | 87.7 (9) | 91 | 241 | 349 |
| rsc-kit (Nitro, Bun) | `/static` | 37,957 | 1.2 | 2.9 | 1.2 | 0.8 | 0.0 (0) | 100 | 118 | 27 |
| rsc-kit (Nitro, Bun) | `/dynamic` | 2,770 | 16.3 | 47.7 | 16.7 | 3.8 | 87.9 (10) | 100 | 149 | 519 |
| rsc-kit (Nitro, Bun) | `/dynamic-ppr` | 3,493 | 11.8 | 34.7 | 12.2 | 3.8 | 87.7 (9) | 100 | 133 | 411 |
| rsc-kit, prerender off (Node) | `/static` | 2,010 | 18.7 | 34.3 | 22.5 | 3.2 | 87.7 (9) | 120 | 365 | 780 |
| rsc-kit, prerender off (Node) | `/dynamic` | 1,979 | 18.7 | 34.5 | 22.9 | 3.3 | 87.9 (10) | 120 | 366 | 760 |
| rsc-kit, prerender off (Node) | `/dynamic-ppr` | 1,647 | 20.4 | 72.3 | 25.2 | 3.3 | 87.7 (9) | 120 | 349 | 857 |

## Second run

| server | page | req/s | TTFB p50 ms | TTFB p99 ms | whole p50 ms | html kB gz | js kB gz (files) | RSS idle MB | RSS peak MB | CPU ms / 1k req |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Next 16 (next start, Node) | `/static` | 3,531 | 10.2 | 32.3 | 12.4 | 3.1 | 173.1 (6) | 284 | 419 | 533 |
| Next 16 (next start, Node) | `/dynamic` | 723 | 9.7 | 32.3 | 65.0 | 3.6 | 173.1 (6) | 284 | 453 | 2155 |
| Next 16 (next start, Node) | `/dynamic-ppr` | 917 | 14.6 | 32.3 | 53.6 | 3.7 | 173.1 (6) | 284 | 563 | 1746 |
| TanStack Start (Nitro, Node) | `/static` | 6,218 | 7.0 | 16.3 | 7.0 | 1.6 | 110.3 (3) | 98 | 333 | 210 |
| TanStack Start (Nitro, Node) | `/dynamic` | 6,154 | 7.2 | 16.3 | 7.2 | 1.7 | 110.4 (3) | 98 | 333 | 201 |
| TanStack Start (Nitro, Node) | `/dynamic-ppr` | 6,245 | 7.1 | 16.0 | 7.1 | 1.7 | 110.4 (3) | 98 | 333 | 197 |
| rsc-kit (Nitro, Node) | `/static` | 24,008 | 2.0 | 4.0 | 2.0 | 0.8 | 0.0 (0) | 95 | 218 | 43 |
| rsc-kit (Nitro, Node) | `/dynamic` | 2,056 | 14.3 | 24.2 | 23.1 | 3.8 | 87.9 (10) | 95 | 335 | 780 |
| rsc-kit (Nitro, Node) | `/dynamic-ppr` | 2,551 | 11.9 | 20.6 | 18.6 | 3.8 | 87.7 (9) | 95 | 366 | 624 |
| rsc-kit, gzip off (Node) | `/static` | 19,703 | 2.4 | 4.8 | 2.4 | 0.8 | 0.0 (0) | 95 | 226 | 52 |
| rsc-kit, gzip off (Node) | `/dynamic` | 2,276 | 9.7 | 38.4 | 19.5 | 3.8 | 87.9 (10) | 95 | 312 | 516 |
| rsc-kit, gzip off (Node) | `/dynamic-ppr` | 2,933 | 7.7 | 29.6 | 15.1 | 3.8 | 87.7 (9) | 95 | 364 | 369 |
| rsc-kit (Nitro, Bun) | `/static` | 39,030 | 1.2 | 2.7 | 1.2 | 0.8 | 0.0 (0) | 94 | 113 | 26 |
| rsc-kit (Nitro, Bun) | `/dynamic` | 3,242 | 14.0 | 31.4 | 14.3 | 3.8 | 87.9 (10) | 94 | 171 | 457 |
| rsc-kit (Nitro, Bun) | `/dynamic-ppr` | 3,623 | 11.5 | 32.3 | 11.9 | 3.8 | 87.7 (9) | 94 | 176 | 399 |
| rsc-kit, prerender off (Node) | `/static` | 2,007 | 19.1 | 38.6 | 22.6 | 3.2 | 87.7 (9) | 114 | 339 | 777 |
| rsc-kit, prerender off (Node) | `/dynamic` | 1,638 | 20.5 | 101.1 | 25.9 | 3.3 | 87.9 (10) | 114 | 346 | 845 |
| rsc-kit, prerender off (Node) | `/dynamic-ppr` | 1,916 | 20.1 | 45.4 | 23.5 | 3.3 | 87.7 (9) | 114 | 310 | 760 |
