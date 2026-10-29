/**
 * Unit Tests - /help Command & 11-Category Command Directory
 * Menguji kepatuhan batas karakter embed Discord, pemetaan 11 kategori resmi,
 * badge hak akses, parameter, dan select menu dropdown.
 */

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const helpCommand = require('../src/commands/help');
const {
  AccessLevel,
  CommandCategory,
  CategoryMeta,
  COMMAND_REGISTRY
} = require('../src/utils/rbac');

describe('Help Command & 11-Category Directory Tests', () => {
  test('1. Metadata command /help harus valid dan dapat diakses semua member', () => {
    assert.equal(helpCommand.data.name, 'help');
    assert.equal(helpCommand.accessLevel, AccessLevel.MEMBER);
    assert.equal(helpCommand.category, CommandCategory.UMUM);

    const kategoriOption = helpCommand.data.options.find(opt => opt.name === 'kategori');
    assert.ok(kategoriOption, 'Harus memiliki opsi kategori');
    assert.equal(kategoriOption.autocomplete, true);
  });

  test('2. createOverviewEmbed harus menghasilkan embed Discord yang valid dan mematuhi batas karakter', () => {
    const embed = helpCommand.createOverviewEmbed();
    const data = embed.toJSON();

    assert.ok(data.title);
    assert.ok(data.title.length <= 256, 'Title tidak boleh melebihi 256 karakter');

    assert.ok(data.description);
    assert.ok(data.description.length <= 4096, 'Description tidak boleh melebihi 4096 karakter');

    assert.equal(data.fields.length, 11, 'Harus memiliki 11 fields untuk 11 kategori');

    // Total karakter embed Discord maksimal 6000
    let totalChars = data.title.length + data.description.length;
    for (const f of data.fields) {
      assert.ok(f.name.length <= 256, 'Field name <= 256');
      assert.ok(f.value.length <= 1024, 'Field value <= 1024');
      totalChars += f.name.length + f.value.length;
    }
    if (data.footer) totalChars += data.footer.text.length;

    assert.ok(totalChars <= 6000, `Total karakter (${totalChars}) tidak boleh melebihi 6000`);
  });

  test('3. createCategoryEmbed harus mematuhi batas Discord API di SELURUH 11 kategori', () => {
    for (const catId of Object.values(CommandCategory)) {
      const embed = helpCommand.createCategoryEmbed(catId);
      const data = embed.toJSON();

      assert.ok(data.title.length <= 256, `Title kategori ${catId} <= 256 chars`);
      assert.ok(data.description.length <= 4096, `Description kategori ${catId} <= 4096 chars`);

      let totalChars = data.title.length + data.description.length;
      for (const f of data.fields) {
        assert.ok(f.name.length <= 256, `Field name ${f.name} <= 256 chars`);
        assert.ok(f.value.length <= 1024, `Field value pada ${f.name} <= 1024 chars`);
        assert.ok(f.value.includes('**Akses:**'), `Field ${f.name} harus memuat info akses`);
        assert.ok(f.value.includes('**Deskripsi:**'), `Field ${f.name} harus memuat deskripsi`);
        assert.ok(f.value.includes('**Penggunaan:**'), `Field ${f.name} harus memuat pola penggunaan`);
        totalChars += f.name.length + f.value.length;
      }
      if (data.footer) totalChars += data.footer.text.length;

      assert.ok(totalChars <= 6000, `Total karakter kategori ${catId} (${totalChars}) <= 6000`);
    }
  });

  test('4. Seluruh command di COMMAND_REGISTRY harus muncul di kategori yang bersangkutan pada /help', () => {
    for (const [cmdName, meta] of Object.entries(COMMAND_REGISTRY)) {
      const embed = helpCommand.createCategoryEmbed(meta.category);
      const data = embed.toJSON();
      const hasCommandField = data.fields.some(f => f.name === `/${cmdName}`);
      assert.ok(hasCommandField, `Command /${cmdName} harus muncul di embed kategori ${meta.category}`);
    }
  });

  test('5. createCategorySelectRow harus membuat ActionRow dengan 12 opsi navigasi (1 Overview + 11 Kategori)', () => {
    const row = helpCommand.createCategorySelectRow('music');
    const json = row.toJSON();

    assert.equal(json.type, 1); // ActionRow
    assert.equal(json.components.length, 1);

    const selectMenu = json.components[0];
    assert.equal(selectMenu.custom_id, 'help_category_select');
    assert.equal(selectMenu.options.length, 12, 'Harus memiliki 1 opsi overview + 11 opsi kategori');

    const overviewOpt = selectMenu.options.find(o => o.value === 'overview');
    assert.ok(overviewOpt);
    assert.equal(overviewOpt.default, false);

    const musicOpt = selectMenu.options.find(o => o.value === 'music');
    assert.ok(musicOpt);
    assert.equal(musicOpt.default, true, 'Opsi music harus default saat categoryId="music"');
  });

  test('6. Autocomplete harus menyaring pilihan sesuai input pengguna', async () => {
    let respondedData = [];
    const mockInteraction = {
      options: {
        getFocused: () => 'sholat'
      },
      respond: async (data) => {
        respondedData = data;
      }
    };

    await helpCommand.autocomplete(mockInteraction);
    assert.ok(respondedData.length > 0);
    assert.ok(respondedData.some(d => d.value === 'prayer'));
  });
});
