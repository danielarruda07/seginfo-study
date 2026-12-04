import { describe, expect, it } from 'vitest';
import { mascararCpf, mascararDocumento, mascararEmail, mascararNome, mascararTelefone, mascararTexto } from '@seginfo/shared';

describe('mascaramento mínimo de dados pessoais', () => {
  it('nome: primeiro inteiro, demais com inicial; partículas intactas', () => {
    expect(mascararNome('João Pedro Silva')).toBe('João P**** S****');
    expect(mascararNome('Maria')).toBe('Maria');
    expect(mascararNome('Ana de Souza Lima')).toBe('Ana de S**** L***');
    expect(mascararNome('  ')).toBe('');
  });

  it('cpf: esconde 3 primeiros e verificador, mantém 6 do meio', () => {
    expect(mascararCpf('123.456.789-09')).toBe('***.456.789-**');
    expect(mascararCpf('12345678909')).toBe('***.456.789-**');
    expect(mascararCpf('123')).toBe('***'); // inválido não vaza
    expect(mascararCpf('')).toBe('');
  });

  it('email: 3 letras (ou 1 se curto) + domínio inteiro', () => {
    expect(mascararEmail('joao.silva@gmail.com')).toBe('joa*******@gmail.com');
    expect(mascararEmail('ab@x.com')).toBe('a*@x.com');
    expect(mascararEmail('semarroba')).toBe('*********');
  });

  it('telefone: DDD, primeiro dígito e 4 últimos; aceita +55', () => {
    expect(mascararTelefone('(11) 98765-4321')).toBe('(11) 9****-4321');
    expect(mascararTelefone('1133334444')).toBe('(11) 3***-4444');
    expect(mascararTelefone('+55 11 98765-4321')).toBe('(11) 9****-4321');
  });

  it('documento: CPF mascarado, CNPJ formatado sem máscara', () => {
    expect(mascararDocumento('12345678909')).toBe('***.456.789-**');
    expect(mascararDocumento('11222333000181')).toBe('11.222.333/0001-81');
  });

  it('texto livre: mascara e-mail e CPF embutidos', () => {
    expect(mascararTexto('conta joao.silva@gmail.com cpf 123.456.789-09 sacou')).toBe('conta joa*******@gmail.com cpf ***.456.789-** sacou');
    expect(mascararTexto('pedido 7123456789012345678 ok')).toBe('pedido 7123456789012345678 ok'); // não confunde id longo com CPF
  });
});
