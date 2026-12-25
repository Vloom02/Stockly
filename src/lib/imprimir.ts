// Imprimir. window.print() no abre nada dentro de la app de Android (WebView): ahí se usa el
// diálogo de impresión del sistema (plugin de Capgo), que además ofrece "Guardar como PDF".

/** Imprime un documento HTML armado aparte (no la pantalla). */
export async function imprimirHtml(nombre: string, html: string) {
  const { Printer } = await import('@capgo/capacitor-printer');
  await Printer.printHtml({ name: nombre, html });
}
