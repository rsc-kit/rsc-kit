| server | page | req/s | TTFB p50 ms | TTFB p99 ms | html kB gz | js kB gz (files) | RSS idle MB | RSS peak MB | CPU ms / 1k req |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Next 16 (next start, Node) | `/static` | 4,162 | 8.6 | 14.3 | 3.1 | 173.1 (6) | 303 | 474 | 458 |
| Next 16 (next start, Node) | `/dynamic` | 767 | 9.8 | 19.7 | 3.6 | 173.1 (6) | 303 | 566 | 2055 |
| Next 16 (next start, Node) | `/dynamic-ppr` | 902 | 13.7 | 31.4 | 3.7 | 173.1 (6) | 303 | 576 | 1786 |
| TanStack Start (Nitro, Node) | `/static` | 6,215 | 7.0 | 16.5 | 1.6 | 110.3 (3) | 99 | 333 | 209 |
| TanStack Start (Nitro, Node) | `/dynamic` | 6,138 | 7.2 | 16.9 | 1.7 | 110.4 (3) | 99 | 333 | 201 |
| TanStack Start (Nitro, Node) | `/dynamic-ppr` | 6,161 | 7.2 | 16.7 | 1.7 | 110.4 (3) | 99 | 333 | 199 |
| rsc-kit (Nitro, Node) | `/static` | 23,814 | 1.9 | 4.0 | 0.8 | 0.0 (0) | 94 | 221 | 43 |
| rsc-kit (Nitro, Node) | `/dynamic` | 2,072 | 14.2 | 27.0 | 3.6 | 86.2 (10) | 94 | 318 | 742 |
| rsc-kit (Nitro, Node) | `/dynamic-ppr` | 2,684 | 11.6 | 17.9 | 3.6 | 86.1 (9) | 94 | 320 | 562 |
| rsc-kit, gzip off (Node) | `/static` | 19,586 | 2.4 | 4.9 | 0.8 | 0.0 (0) | 95 | 223 | 52 |
| rsc-kit, gzip off (Node) | `/dynamic` | 2,318 | 9.6 | 38.0 | 3.6 | 86.2 (10) | 95 | 301 | 483 |
| rsc-kit, gzip off (Node) | `/dynamic-ppr` | 2,996 | 7.3 | 28.7 | 3.6 | 86.1 (9) | 95 | 303 | 350 |
| rsc-kit (Nitro, Bun) | `/static` | 33,226 | 1.3 | 3.1 | 0.8 | 0.0 (0) | 101 | 115 | 30 |
| rsc-kit (Nitro, Bun) | `/dynamic` | 3,284 | 14.1 | 30.5 | 3.6 | 86.2 (10) | 101 | 175 | 446 |
| rsc-kit (Nitro, Bun) | `/dynamic-ppr` | 3,695 | 11.3 | 32.3 | 3.6 | 86.1 (9) | 101 | 178 | 387 |
| rsc-kit, prerender off (Node) | `/static` | 2,020 | 18.8 | 39.2 | 2.9 | 86.1 (9) | 116 | 386 | 759 |
| rsc-kit, prerender off (Node) | `/dynamic` | 2,013 | 19.4 | 38.3 | 3.1 | 86.2 (10) | 116 | 388 | 734 |
| rsc-kit, prerender off (Node) | `/dynamic-ppr` | 2,032 | 19.0 | 38.1 | 3.0 | 86.1 (9) | 116 | 388 | 709 |
