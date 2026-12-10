# Constrular · Desempenho dos vendedores

Sistema web (página estática) para acompanhar metas, vendas, conversas e treinamentos dos vendedores das filiais.

- Página: `index.html` (sem build). Bibliotecas locais: `supabase.js` (supabase-js 2.49.4), `pdf.min.js` / `pdf.worker.min.js` (pdf.js 3.11.174).
- Dados e login: Supabase (projeto da organização Constrular). Cada gerente só acessa a própria filial (Row Level Security).
- Publicação: Vercel, importando este repositório (framework "Other", sem comando de build).
