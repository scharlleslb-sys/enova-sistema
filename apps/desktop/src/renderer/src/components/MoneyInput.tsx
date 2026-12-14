import { NumberInput, type NumberInputProps } from '@mantine/core';

/** Campo de valor em reais. Trabalha em centavos (inteiro) para não haver erro de arredondamento. */
export function MoneyInput({
  value,
  onChange,
  ...props
}: Omit<NumberInputProps, 'value' | 'onChange'> & { value: number | null; onChange(cents: number | null): void }) {
  return (
    <NumberInput
      prefix="R$ "
      decimalSeparator=","
      thousandSeparator="."
      decimalScale={2}
      fixedDecimalScale
      min={0}
      hideControls
      allowNegative={false}
      value={value == null ? '' : value / 100}
      onChange={(v) => onChange(v === '' || v == null ? null : Math.round(Number(v) * 100))}
      {...props}
    />
  );
}
