# LaTeXNC Fast Private Compiler (ready for Hugging Face Spaces Docker / VPS / Fly.io)
FROM node:22-bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive
ENV PORT=7860

RUN apt-get update && apt-get install -y --no-install-recommends \
    texlive-latex-base \
    texlive-latex-recommended \
    texlive-latex-extra \
    texlive-fonts-recommended \
    texlive-fonts-extra \
    texlive-lang-french \
    texlive-lang-english \
    texlive-science \
    texlive-bibtex-extra \
    texlive-pictures \
    biber \
    latexmk \
    && rm -rf /var/lib/apt/lists/*

# Non-root user required by Hugging Face Spaces (uid 1000)
RUN useradd -m -u 1000 compiler
WORKDIR /app
COPY server.mjs /app/server.mjs
RUN chown -R compiler:compiler /app

USER compiler
EXPOSE 7860

CMD ["node", "/app/server.mjs"]
