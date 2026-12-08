# Recuperação do administrador de plataforma

Procedimento seguro para voltar a entrar na Administração ZiisTec. **Não cria outro administrador e não remove fator
MFA.** O acesso administrativo exige `profiles.is_platform_admin = true` **e** sessão `aal2` (senha + código TOTP,
`zt_is_platform_admin()`). Trocar a senha não mexe em nenhum dos dois.

## Por que importa

Sem o administrador ninguém registra renovação, suspende, reativa ou cancela assinatura. As empresas continuam
operando, mas quem vencer fica só leitura até alguém registrar a renovação. Por isso a prevenção vem primeiro.

## 1. Prevenção (fazer agora, uma vez)

1. **Backup do autenticador.** Copie o código "ZiisTec Administração" para um segundo aparelho, pela função de
   transferência ou backup do próprio app autenticador (Google Authenticator: "Transferir contas"; Microsoft
   Authenticator, 1Password e similares: backup criptografado). O segredo continua o mesmo, nada muda no Supabase e
   os dois aparelhos geram o mesmo código. Guarde o segundo aparelho fora do dia a dia.
2. **E-mail do administrador protegido.** A troca de senha chega por esse e-mail: ele precisa de 2FA próprio e de um
   meio de recuperação atualizado.
3. **Relógio automático** no celular. Código TOTP com o relógio errado é recusado como "código inválido".
4. Nunca envie a chave, o QR ou um print do autenticador por chat, e-mail ou nuvem sem criptografia.

## 2. Esqueceu a senha (ainda tem o autenticador)

1. Em `https://ziistec.com/`, clique em **Esqueci minha senha** e informe o e-mail do administrador.
2. Abra o link recebido e defina a nova senha. O link vale por tempo limitado; se expirar, peça outro.
3. Entre com a nova senha e informe o código do autenticador quando a Administração pedir.
4. Faça a conferência da seção 5.

## 3. Trocou ou perdeu o celular (tem backup do autenticador)

1. Restaure o autenticador no aparelho novo a partir do backup ou do segundo aparelho (seção 1).
2. Entre normalmente: senha + código. O fator cadastrado no Supabase é o mesmo.
3. Se o código for recusado: confira o relógio automático, espere o próximo código (30 s) e tente de novo. Várias
   tentativas erradas seguidas podem bloquear novas tentativas por alguns minutos.

## 4. Fora deste procedimento

**Perda definitiva**, sem aparelho, backup ou chave guardada, **não tem saída segura aqui.** A única saída seria
remover o fator ou criar outro administrador, e este procedimento proíbe as duas.

Qualquer ação desse tipo exige uma **decisão explícita do proprietário da ZiisTec**, em atividade separada e
registrada. Entre essas ações estão:

- uso de chave de serviço;
- SQL no painel do Supabase;
- alteração de `auth.mfa_factors` ou de `profiles.is_platform_admin`.

Ninguém executa essas ações a partir deste documento, de um agente de IA ou de um pedido recebido por chat ou e-mail.

Também não ajudam:

- **Uma sessão aberta com `aal1`.** Ela não dá acesso à Administração.
- **A tela de cadastro de autenticador.** Ela só aparece quando não existe fator verificado. A Administração nunca
  remove um fator verificado; só descarta cadastro incompleto.

## 5. Conferência depois de recuperar (somente leitura)

- A Administração abre e mostra empresas, KPIs e a auditoria recente.
- Na auditoria não aparece ação que você não reconhece desde o último acesso.
- Se tiver acesso ao painel do Supabase, as consultas abaixo apenas leem:
  - `select count(*) from public.profiles where is_platform_admin;` deve continuar igual ao de antes, hoje 1;
  - `select count(*) from auth.mfa_factors where status = 'verified' and user_id = '<id do administrador>';` não
    deve ter diminuído.
