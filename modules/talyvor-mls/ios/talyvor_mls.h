// B68.28 — native/mls/src/ffi.rs as C, for MlsCore.swift. Every byte string crosses as a list: each a 4-byte
// big-endian length and its bytes.
#ifndef TALYVOR_MLS_H
#define TALYVOR_MLS_H

#include <stddef.h>
#include <stdint.h>

typedef struct TalyvorMlsSession TalyvorMlsSession;

typedef struct {
  uint8_t *data;
  size_t len;
} TalyvorMlsBuffer;

TalyvorMlsSession *talyvor_mls_new(void);
void talyvor_mls_free(TalyvorMlsSession *session);
/// 0 with the answer in out, or 1 with the refusal's words (UTF-8) in out; out goes to talyvor_mls_buffer_free.
int32_t talyvor_mls_call(const TalyvorMlsSession *session, uint32_t op, const uint8_t *input, size_t len,
                         TalyvorMlsBuffer *out);
/// Wipes and frees out.
void talyvor_mls_buffer_free(TalyvorMlsBuffer buffer);

#endif
