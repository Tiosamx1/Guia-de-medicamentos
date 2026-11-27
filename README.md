# Guia de Medicamentos

Guia de bolso para estudo de enfermagem: 128 medicamentos hospitalares e de farmácia, em ordem alfabética, com diluição, reconstituição, posologia, efeitos adversos, indicações e cuidados de enfermagem. Inclui quiz com 657 perguntas, desempenho por matéria, favoritos, login com nome de usuário ou conta Google e calculadoras (gotejamento, regra de três e drogas vasoativas em BIC).

Autoria: **Thiago Moreira Chaves**, Estudante de Enfermagem, com o apoio do Claude (Anthropic).

Site publicado: https://guia-de-diluicoes.vercel.app

> Material de estudo com doses usuais para adultos. Sempre confira a prescrição, a bula e o protocolo da sua instituição.

## Arquivos

| Arquivo | Conteúdo |
|---|---|
| `index.html` | Página do app (telas, estilos e login) |
| `app.js` | Lógica: guia, ficha, favoritos, quiz, desempenho, perfil e cálculos |
| `data.js` a `data4.js` | Fichas dos medicamentos e perguntas do quiz |
| `data5.js` | Apresentações por via (IV, IM, VO, tópica etc.) | Fichas dos medicamentos e perguntas do quiz |
| `sw.js`, `manifest.webmanifest`, `icon.svg` | Instalação como app e uso offline |
| `android/` | APK antigo para Android e seu código-fonte (versão anterior, sem login) |

## Login

As contas ficam salvas no navegador de cada aparelho (localStorage), com a senha guardada como hash SHA-256. Não há servidor: a conta não passa de um aparelho para outro.

## Instalar no celular

- **Android (Chrome):** abrir o site, menu ⋮ → **Instalar app**.
- **iPhone (Safari):** abrir o site, Compartilhar → **Adicionar à Tela de Início**.

## Publicar

É um site estático, sem etapa de build. Na Vercel, importe este repositório sem framework e sem comando de build.
