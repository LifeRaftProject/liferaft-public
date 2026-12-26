/* Life Raft: small, strict JSON Schema checker.
   The same file runs in the pages, in the build tools and in the tests, so
   everybody uses the same rules. It knows a fixed set of keywords. A schema
   with any other keyword is refused, so no rule is ever skipped silently.
   Created by Robel. */
(function (root, factory) {
  'use strict';
  var made = factory();
  if (typeof module === 'object' && module.exports) { module.exports = made; } else { root.LRSchema = made; }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var IGNORED = { $schema: 1, $id: 1, $comment: 1, $defs: 1, title: 1, description: 1 };
  var KNOWN = {
    $ref: 1, type: 1, 'const': 1, 'enum': 1, properties: 1, required: 1, additionalProperties: 1, propertyNames: 1,
    items: 1, minItems: 1, maxItems: 1, uniqueItems: 1, minLength: 1, maxLength: 1, pattern: 1,
    minimum: 1, maximum: 1, anyOf: 1
  };
  var MAX_DEPTH = 40;

  function has(object, key) { return Object.prototype.hasOwnProperty.call(object, key); }

  function typeOf(value) {
    if (value === null) { return 'null'; }
    if (Array.isArray(value)) { return 'array'; }
    if (typeof value === 'number') { return isFinite(value) ? (Math.floor(value) === value ? 'integer' : 'number') : 'invalid'; }
    return typeof value;
  }

  function matchesType(value, wanted) {
    var actual = typeOf(value);
    return actual === wanted || (wanted === 'number' && actual === 'integer');
  }

  // Counts characters the way a reader would, not UTF-16 halves.
  function lengthOf(text) {
    var count = 0;
    for (var i = 0; i < text.length; i++) {
      var code = text.charCodeAt(i);
      if (code >= 0xD800 && code <= 0xDBFF && i + 1 < text.length) { i++; }
      count++;
    }
    return count;
  }

  /* schemas: { 'public-catalog.json': {...}, 'common.json': {...} } */
  function create(schemas) {
    Object.keys(schemas).forEach(function (name) { inspect(schemas[name], name, 0); });

    function inspect(schema, where, depth) {
      if (depth > MAX_DEPTH) { throw new Error('Schema too deep: ' + where); }
      if (typeof schema === 'boolean') { return; }
      if (typeOf(schema) !== 'object') { throw new Error('Not a schema: ' + where); }
      Object.keys(schema).forEach(function (key) {
        if (!has(IGNORED, key) && !has(KNOWN, key)) { throw new Error('Unknown schema keyword "' + key + '" in ' + where); }
      });
      if (schema.$ref) { resolve(schema.$ref, where.split('#')[0]); }
      ['properties', '$defs'].forEach(function (group) {
        if (schema[group]) {
          Object.keys(schema[group]).forEach(function (key) { inspect(schema[group][key], where + '#' + group + '/' + key, depth + 1); });
        }
      });
      ['additionalProperties', 'propertyNames', 'items'].forEach(function (key) {
        if (schema[key] !== undefined) { inspect(schema[key], where + '#' + key, depth + 1); }
      });
      (schema.anyOf || []).forEach(function (option, i) { inspect(option, where + '#anyOf/' + i, depth + 1); });
    }

    function resolve(ref, currentFile) {
      var parts = ref.split('#');
      var file = parts[0] || currentFile;
      if (!has(schemas, file)) { throw new Error('Unknown schema file in $ref: ' + ref); }
      var node = schemas[file];
      if (parts[1]) {
        parts[1].split('/').slice(1).forEach(function (step) {
          if (!node || !has(node, step)) { throw new Error('Unknown target in $ref: ' + ref); }
          node = node[step];
        });
      }
      return { schema: node, file: file };
    }

    function check(value, schema, file, path, errors, depth) {
      if (errors.length >= 20) { return; }
      if (depth > MAX_DEPTH) { errors.push({ path: path, rule: 'depth' }); return; }
      if (schema === true) { return; }
      if (schema === false) { errors.push({ path: path, rule: 'not allowed' }); return; }

      if (schema.$ref) {
        var target = resolve(schema.$ref, file);
        check(value, target.schema, target.file, path, errors, depth + 1);
      }
      if (schema.type !== undefined) {
        var types = Array.isArray(schema.type) ? schema.type : [schema.type];
        if (!types.some(function (type) { return matchesType(value, type); })) {
          errors.push({ path: path, rule: 'type ' + types.join('|') });
          return;
        }
      }
      if (has(schema, 'const') && value !== schema['const']) { errors.push({ path: path, rule: 'const' }); }
      if (schema['enum'] && schema['enum'].indexOf(value) === -1) { errors.push({ path: path, rule: 'enum' }); }

      if (typeof value === 'string') {
        if (schema.minLength !== undefined && lengthOf(value) < schema.minLength) { errors.push({ path: path, rule: 'minLength' }); }
        if (schema.maxLength !== undefined && lengthOf(value) > schema.maxLength) { errors.push({ path: path, rule: 'maxLength' }); }
        if (schema.pattern !== undefined && !(new RegExp(schema.pattern)).test(value)) { errors.push({ path: path, rule: 'pattern' }); }
      }
      if (typeof value === 'number') {
        if (schema.minimum !== undefined && value < schema.minimum) { errors.push({ path: path, rule: 'minimum' }); }
        if (schema.maximum !== undefined && value > schema.maximum) { errors.push({ path: path, rule: 'maximum' }); }
      }
      if (Array.isArray(value)) {
        if (schema.minItems !== undefined && value.length < schema.minItems) { errors.push({ path: path, rule: 'minItems' }); }
        if (schema.maxItems !== undefined && value.length > schema.maxItems) { errors.push({ path: path, rule: 'maxItems' }); return; }
        if (schema.uniqueItems) {
          var seen = {};
          value.forEach(function (item) {
            var key = JSON.stringify(item);
            if (has(seen, key)) { errors.push({ path: path, rule: 'uniqueItems' }); }
            seen[key] = 1;
          });
        }
        if (schema.items !== undefined) {
          value.forEach(function (item, i) { check(item, schema.items, file, path + '/' + i, errors, depth + 1); });
        }
      }
      if (typeOf(value) === 'object') {
        (schema.required || []).forEach(function (key) {
          if (!has(value, key)) { errors.push({ path: path + '/' + key, rule: 'required' }); }
        });
        Object.keys(value).forEach(function (key) {
          if (schema.propertyNames !== undefined) { check(key, schema.propertyNames, file, path + '/' + key, errors, depth + 1); }
          if (schema.properties && has(schema.properties, key)) {
            check(value[key], schema.properties[key], file, path + '/' + key, errors, depth + 1);
          } else if (schema.additionalProperties !== undefined) {
            check(value[key], schema.additionalProperties, file, path + '/' + key, errors, depth + 1);
          }
        });
      }
      if (schema.anyOf) {
        var fits = schema.anyOf.some(function (option) {
          var own = [];
          check(value, option, file, path, own, depth + 1);
          return own.length === 0;
        });
        if (!fits) { errors.push({ path: path, rule: 'anyOf' }); }
      }
    }

    return {
      /* name: 'file.json' or 'file.json#/$defs/part'.
         Returns a list of problems. An empty list means valid. */
      validate: function (name, value) {
        var target = resolve(name, '');
        var errors = [];
        check(value, target.schema, target.file, '', errors, 0);
        return errors;
      },
      isValid: function (name, value) { return this.validate(name, value).length === 0; }
    };
  }

  return { create: create };
});
