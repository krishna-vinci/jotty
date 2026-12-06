FROM golang:1.25 AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/jotty-mcp ./cmd/jotty-mcp

FROM build AS test
ENV CGO_ENABLED=1
CMD ["go", "test", "-race", "./..."]

FROM alpine:3.23 AS runtime
RUN apk add --no-cache ca-certificates wget
COPY --from=build /out/jotty-mcp /usr/local/bin/jotty-mcp
USER 65532:65532
EXPOSE 8923
ENTRYPOINT ["jotty-mcp"]
