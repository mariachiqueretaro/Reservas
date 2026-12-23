(function (global) {
  const CSV_COLUMNS = [
    {key: 'fecha', label: 'Fecha', required: true, aliases: ['fecha', 'fechas', 'date']},
    {key: 'dia', label: 'Día', required: true, aliases: ['dia', 'día', 'day']},
    {key: 'hora', label: 'Hora', required: true, aliases: ['hora', 'horario', 'time']},
    {key: 'notas', label: 'Notas', required: false, aliases: ['nota', 'notas', 'observaciones', 'comments']},
    {key: 'lugar', label: 'Lugar', required: true, aliases: ['lugar', 'lugar evento', 'ubicacion', 'ubicación', 'location']},
    {key: 'encargado', label: 'Encargado', required: false, aliases: ['encargado', 'responsable', 'musico encargado', 'músico encargado']},
    {key: 'pago', label: 'Pago', required: false, numeric: true, aliases: ['pago', 'pago evento', 'total pago', 'payment']},
    {key: 'numMusicos', label: 'Número de músicos', required: false, numeric: true, aliases: ['musicos', 'músicos', 'numero musicos', 'número músicos', 'cantidad musicos', 'cantidad músicos']},
    {key: 'transPago', label: 'Pago de transporte', required: false, numeric: true, aliases: ['transporte', 'pago transporte', 'trans pago', 'transport', 'transporte pago']},
    {key: 'avisos', label: 'Avisos', required: false, aliases: ['aviso', 'avisos', 'alertas', 'warnings']}
  ];

  function parseCSVRows(csvText) {
    const text = String(csvText || '').replace(/^\uFEFF/, '');
    const rows = [];
    let row = [];
    let current = '';
    let inQuotes = false;

    for (let i = 0; i < text.length; i++) {
      const char = text[i];
      if (char === '"') {
        if (inQuotes && text[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (char === ',' && !inQuotes) {
        row.push(current.trim());
        current = '';
      } else if ((char === '\n' || char === '\r') && !inQuotes) {
        row.push(current.trim());
        current = '';
        if (row.some(value => value !== '')) rows.push(row);
        row = [];
        if (char === '\r' && text[i + 1] === '\n') i++;
      } else {
        current += char;
      }
    }

    if (inQuotes) throw new Error('CSV con comillas sin cerrar');
    if (current.length || row.length) {
      row.push(current.trim());
      if (row.some(value => value !== '')) rows.push(row);
    }
    return rows;
  }

  function normalizeCSVHeader(value) {
    return (value || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  }

  function sanitizeNumber(value) {
    const clean = (value || '').toString().trim();
    if (!clean) return '0';
    let normalized = clean.replace(/[$\s]/g, '');
    if (normalized.includes(',')) {
      normalized = normalized.replace(/\./g, '').replace(',', '.');
    } else if ((normalized.match(/\./g) || []).length > 0) {
      const dotParts = normalized.split('.');
      if (dotParts.length === 2 && dotParts[1].length === 3) {
        normalized = dotParts.join('');
      }
    }
    const number = Number(normalized);
    return Number.isFinite(number) ? number.toString() : '0';
  }

  function validateCSV(rows) {
    const errors = [];
    const warnings = [];
    let validRows = 0;

    if (!rows.length) {
      return {valid: false, errors: ['El archivo CSV está vacío o no contiene encabezados.'], warnings, validRows, totalRows: 0, headerErrors: 1};
    }

    const headers = rows[0];
    if (headers.length !== CSV_COLUMNS.length) {
      errors.push(`Se encontraron ${headers.length} columnas en el encabezado; se requieren exactamente ${CSV_COLUMNS.length}.`);
    }

    CSV_COLUMNS.forEach((column, index) => {
      const header = headers[index] || '';
      const normalizedHeader = normalizeCSVHeader(header);
      const aliases = [column.label, ...column.aliases].map(normalizeCSVHeader);
      if (!header) {
        errors.push(`Columna ${index + 1} (${column.label}): encabezado vacío.`);
      } else if (!aliases.includes(normalizedHeader)) {
        warnings.push(`Columna ${index + 1}: encabezado "${header}" no coincide con "${CSV_COLUMNS[index].label}".`);
      }
    });

    rows.slice(1).forEach((row, rowIndex) => {
      const csvRowNumber = rowIndex + 2;
      let rowValid = true;
      if (row.length !== CSV_COLUMNS.length) {
        errors.push(`Fila ${csvRowNumber}: tiene ${row.length} columnas; se requieren ${CSV_COLUMNS.length}.`);
        rowValid = false;
      }

      CSV_COLUMNS.forEach((column, index) => {
        const value = (row[index] || '').trim();
        if (column.required && !value) {
          errors.push(`Fila ${csvRowNumber}, ${column.label}: campo obligatorio vacío.`);
          rowValid = false;
        }
        if (column.numeric && value) {
          const cleanedValue = value.replace(/[$.\s]/g, '').replace(/,/g, '.');
          if (!/^[-+]?(?:\d+\.?\d*|\.\d+)$/.test(cleanedValue)) {
            errors.push(`Fila ${csvRowNumber}, ${column.label}: "${value}" no es un número válido.`);
            rowValid = false;
          }
        }
      });

      const fecha = (row[0] || '').trim();
      const hora = (row[2] || '').trim();
      const parsedDate = global.ReservasDateUtils?.parseEventDateObject(fecha, hora);
      if (fecha && !parsedDate) {
        errors.push(`Fila ${csvRowNumber}, Fecha/Hora: "${fecha} ${hora}" no tiene un formato reconocible.`);
        rowValid = false;
      } else if (hora && !/^(\d{1,2})(:?)(\d{2})?\s*(am|pm)?$/i.test(hora.trim())) {
        errors.push(`Fila ${csvRowNumber}, Hora: "${hora}" no tiene un formato válido (ej.: 7:30 PM).`);
        rowValid = false;
      }

      if (rowValid) validRows++;
    });

    return {valid: errors.length === 0, errors, warnings, validRows, totalRows: Math.max(rows.length - 1, 0)};
  }

  function parseCSV(csvText) {
    const rows = parseCSVRows(csvText);
    if (rows.length < 2) return [];
    return rows.slice(1).map((row, rowIndex) => {
      if (row.length < CSV_COLUMNS.length) {
        console.warn(`Fila CSV incompleta (${rowIndex + 2}):`, row);
        return null;
      }
      return {
        fecha: (row[0] || '').trim(),
        dia: (row[1] || '').trim(),
        hora: (row[2] || '').trim(),
        notas: (row[3] || '').trim(),
        lugar: (row[4] || '').trim(),
        encargado: (row[5] || '').trim(),
        pago: sanitizeNumber(row[6]),
        numMusicos: sanitizeNumber(row[7]),
        transPago: sanitizeNumber(row[8]),
        avisos: (row[9] || '').trim()
      };
    }).filter(event => event && event.fecha);
  }

  global.ReservasCSV = {
    CSV_COLUMNS,
    parseCSVRows,
    normalizeCSVHeader,
    sanitizeNumber,
    validateCSV,
    parseCSV
  };
})(typeof window !== 'undefined' ? window : globalThis);
