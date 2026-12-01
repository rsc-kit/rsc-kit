| server | page | req/s | TTFB p50 ms | TTFB p99 ms | html kB gz | js kB gz (files) | RSS idle MB | RSS peak MB | CPU ms / 1k req |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Next 16 (next start, Node) | `/static` | 4,192 | 8.8 | 16.7 | 3.1 | 170.8 (6) | 296 | 412 | 443 |
| Next 16 (next start, Node) | `/dynamic` | 679 | 10.2 | 50.5 | 3.6 | 170.8 (6) | 296 | 449 | 2172 |
| Next 16 (next start, Node) | `/dynamic-ppr` | 831 | 13.0 | 51.7 | 3.7 | 170.8 (6) | 296 | 452 | 1854 |
| TanStack Start (Nitro, Node) | `/static` | 4,938 | 8.8 | 23.3 | 1.7 | 108.4 (3) | 105 | 304 | 256 |
| TanStack Start (Nitro, Node) | `/dynamic` | 5,172 | 8.6 | 19.4 | 1.7 | 108.5 (3) | 105 | 283 | 233 |
| TanStack Start (Nitro, Node) | `/dynamic-ppr` | 5,476 | 8.2 | 18.5 | 1.7 | 108.5 (3) | 105 | 268 | 222 |
| rsc-kit (Nitro, Node) | `/static` | 16,048 | 3.0 | 6.0 | 0.9 | 0.0 (0) | 88 | 131 | 65 |
| rsc-kit (Nitro, Node) | `/dynamic` | 1,873 | 6.6 | 11.4 | 3.7 | 89.1 (10) | 88 | 261 | 893 |
| rsc-kit (Nitro, Node) | `/dynamic-ppr` | 2,365 | 5.9 | 11.9 | 3.6 | 88.9 (9) | 88 | 269 | 701 |
| rsc-kit, gzip off (Node) | `/static` | 12,669 | 3.6 | 7.8 | 0.9 | 0.0 (0) | 89 | 148 | 82 |
| rsc-kit, gzip off (Node) | `/dynamic` | 2,233 | 9.9 | 39.6 | 3.7 | 89.1 (10) | 89 | 248 | 493 |
| rsc-kit, gzip off (Node) | `/dynamic-ppr` | 2,751 | 7.9 | 32.2 | 3.6 | 88.9 (9) | 89 | 261 | 372 |
| rsc-kit (Nitro, Bun) | `/static` | 30,657 | 1.5 | 3.3 | 0.9 | 0.0 (0) | 101 | 111 | 33 |
| rsc-kit (Nitro, Bun) | `/dynamic` | 2,932 | 11.9 | 19.6 | 3.7 | 89.1 (10) | 101 | 151 | 642 |
| rsc-kit (Nitro, Bun) | `/dynamic-ppr` | 3,333 | 8.8 | 20.4 | 3.6 | 88.9 (9) | 101 | 125 | 560 |
| rsc-kit, prerender off (Node) | `/static` | 1,958 | 7.6 | 11.7 | 3.1 | 88.9 (9) | 93 | 279 | 840 |
| rsc-kit, prerender off (Node) | `/dynamic` | 1,888 | 7.9 | 14.0 | 3.2 | 89.1 (10) | 93 | 272 | 831 |
| rsc-kit, prerender off (Node) | `/dynamic-ppr` | 1,796 | 7.9 | 23.5 | 3.2 | 88.9 (9) | 93 | 246 | 844 |
