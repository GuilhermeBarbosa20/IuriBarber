# IuriBarber V4 — site e gestão de marcações

## Abrir no Windows

1. Extrai o ZIP e abre a pasta no Visual Studio Code.
2. Instala Node.js LTS em https://nodejs.org/.
3. No terminal da pasta, executa `npm install` e `npm run dev`.
4. Abre o endereço mostrado no terminal (normalmente http://localhost:5173).

Sem Supabase, o site funciona como demonstração visual, **sem confirmar reservas**.

## Ligar marcações reais

1. Cria um projeto em https://supabase.com.
2. Abre SQL Editor e executa `schema.sql` **num projeto novo e vazio**. Não o voltes a executar numa base já existente.
3. Em Authentication > Users, cria o utilizador do barbeiro.
4. Copia o UUID e executa `insert into public.admin_users(user_id) values ('UUID-AQUI');` no SQL Editor.
5. Em Project Settings > API, copia a URL e a chave **pública** (anon/publishable) para `config.js`. Nunca uses a service_role.
6. Reinicia `npm run dev` e testa uma reserva e o painel em `#admin`.

## Funcionalidades V4

- Confirmação automática; proteção transacional contra sobreposição.
- Segunda a sábado, 10h–13h e 15h–19h; inícios de 30 em 30 minutos.
- Reservas até 30 dias; horário de Portugal continental.
- Pedido de cancelamento por WhatsApp +351 912 591 703; cancelamento real só pelo barbeiro.
- Painel privado: marcações, cancelamentos, bloqueio/desbloqueio de períodos e edição de serviços/preços.
- Os dados pessoais não são apresentados na agenda pública.

## Antes de publicar

**Não está pronto para receber clientes reais sem as seguintes tarefas:**

- Confirmar com o cliente a morada, os preços, a identidade e as fotografias.
- Configurar proteção anti-spam/rate limiting e CAPTCHA verificado no servidor. A RPC de reserva é pública e pode ser abusada.
- Preparar política de privacidade RGPD, prazo de retenção, eliminação de dados e backups.
- Implementar envio seguro de confirmação por email/SMS se necessário.
- Testar concorrência, bloqueios, autenticação, acessibilidade e comportamento em telemóveis.
- Publicar em alojamento HTTPS: `npm run build` gera a pasta `dist`.
- A galeria ainda usa imagens ilustrativas e não tem upload implementado.

**Nota técnica:** o painel usa permissões RLS e uma função SQL para bloquear horários. Não confiar em validações do navegador para proteger dados.
