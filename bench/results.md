| server | page | req/s | TTFB p50 ms | TTFB p99 ms | html kB gz | js kB gz (files) | RSS idle MB | RSS peak MB | CPU ms / 1k req |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Next 16 (next start, Node) | `/static` | 4,473 | 8.0 | 14.6 | 3.1 | 170.8 (6) | 312 | 433 | 430 |
| Next 16 (next start, Node) | `/dynamic` | 862 | 11.2 | 29.1 | 3.6 | 170.8 (6) | 312 | 479 | 1836 |
| Next 16 (next start, Node) | `/dynamic-ppr` | 954 | 10.3 | 27.4 | 3.7 | 170.8 (6) | 312 | 415 | 1668 |
| TanStack Start (Nitro, Node) | `/static` | 5,468 | 8.1 | 18.2 | 1.7 | 108.4 (3) | 105 | 329 | 240 |
| TanStack Start (Nitro, Node) | `/dynamic` | 5,408 | 8.3 | 18.9 | 1.7 | 108.5 (3) | 105 | 302 | 225 |
| TanStack Start (Nitro, Node) | `/dynamic-ppr` | 5,371 | 8.3 | 18.8 | 1.7 | 108.5 (3) | 105 | 302 | 224 |
| rsc-kit (Nitro, Node) | `/static` | 19,595 | 2.4 | 4.9 | 0.9 | 0.0 (0) | 91 | 144 | 53 |
| rsc-kit (Nitro, Node) | `/dynamic` | 1,789 | 6.4 | 13.2 | 3.7 | 87.5 (10) | 91 | 270 | 941 |
| rsc-kit (Nitro, Node) | `/dynamic-ppr` | 2,258 | 6.0 | 12.1 | 3.7 | 87.3 (9) | 91 | 302 | 747 |
| rsc-kit, gzip off (Node) | `/static` | 16,428 | 2.9 | 5.9 | 0.9 | 0.0 (0) | 91 | 134 | 63 |
| rsc-kit, gzip off (Node) | `/dynamic` | 2,260 | 9.9 | 39.1 | 3.7 | 87.5 (10) | 91 | 284 | 499 |
| rsc-kit, gzip off (Node) | `/dynamic-ppr` | 2,909 | 7.6 | 29.7 | 3.7 | 87.3 (9) | 91 | 288 | 363 |
| rsc-kit (Nitro, Bun) | `/static` | 31,269 | 1.5 | 3.3 | 0.9 | 0.0 (0) | 95 | 107 | 32 |
| rsc-kit (Nitro, Bun) | `/dynamic` | 2,844 | 10.6 | 17.6 | 3.7 | 87.5 (10) | 95 | 153 | 655 |
| rsc-kit (Nitro, Bun) | `/dynamic-ppr` | 3,116 | 9.4 | 19.1 | 3.7 | 87.3 (9) | 95 | 129 | 603 |
| rsc-kit, prerender off (Node) | `/static` | 1,877 | 8.2 | 12.8 | 3.1 | 87.3 (9) | 105 | 280 | 865 |
| rsc-kit, prerender off (Node) | `/dynamic` | 1,855 | 8.1 | 13.5 | 3.2 | 87.5 (10) | 105 | 280 | 846 |
| rsc-kit, prerender off (Node) | `/dynamic-ppr` | 1,895 | 7.9 | 12.9 | 3.2 | 87.3 (9) | 105 | 278 | 805 |
