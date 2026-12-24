FROM postgres:18-alpine

# The official entrypoint calls "gosu postgres ..." to drop privileges.
# Use Alpine's equivalent and fail the build if the upstream invocation changes.
RUN apk upgrade --no-cache \
    && apk add --no-cache su-exec \
    && entrypoint="$(command -v docker-entrypoint.sh)" \
    && grep -q 'exec gosu postgres ' "$entrypoint" \
    && sed -i 's/exec gosu postgres /exec su-exec postgres /' "$entrypoint" \
    && rm /usr/local/bin/gosu \
    && ! grep -w gosu "$entrypoint" \
    && test "$(su-exec postgres id -un)" = postgres
