using System;
using System.IO;
using Core.Common.Editor;
using Core.Game;
using Core.Scripting;
using NUnit.Framework;
using UnityEngine;

namespace Core.Dialogue.Vulcanus.Editor
{
    public sealed class VulcanusLuaDialogueScriptEngineTests : GameTest
    {

        [Test]
        public void StoryBooleansAreSharedBetweenActionsAndConditions()
        {
            var story = Game.State.Story;
            var lua = Game.Lua.CreateEngine();

            const string condition = "GameState.Story.Has('met_blacksmith') and GameState.Story.Get('met_blacksmith')";
            Assert.That(lua.EvaluateCondition(condition), Is.False);
            lua.Execute("GameState.Story.Set('met_blacksmith', true)");
            Assert.That(story.Has("met_blacksmith"), Is.True);
            Assert.That(lua.EvaluateCondition(condition), Is.True);
            lua.Execute("GameState.Story.Set('met_blacksmith', false)");
            Assert.That(story.Has("met_blacksmith"), Is.True);
            Assert.That(lua.EvaluateCondition(condition), Is.False);
            lua.Execute("GameState.Story.Remove('met_blacksmith')");
            Assert.That(story.Has("met_blacksmith"), Is.False);
            Assert.That(lua.EvaluateCondition(condition), Is.False);
        }

        [Test]
        public void SharedEngineCanRunOutsideDialogue()
        {
            var lua = Game.Lua.CreateEngine();

            Assert.That(lua.EvaluateCondition("GameState.Story.Has('cutscene_seen')"), Is.False);
            lua.Execute("GameState.Story.Set('cutscene_seen', true)");
            Assert.That(lua.EvaluateCondition("GameState.Story.Has('cutscene_seen')"), Is.True);
        }

        [Test]
        public void StoryValuesAreSharedAndLuaTablesAreSnapshots()
        {
            var lua = Game.Lua.CreateEngine();
            lua.Execute("GameState.Story.Set('quest', { stage = 2, details = { accepted = true, name = '' } }); GameState.Story.Set('ready', false)");
            lua.Execute("GameState.Story.Set('name', 'Ada'); GameState.Story.Set('empty', '')");
            Assert.That(Game.State.Story.Get<string>("name"), Is.EqualTo("Ada"));
            Assert.That(lua.EvaluateCondition("GameState.Story.Get('name') == 'Ada' and GameState.Story.Get('empty') == ''"), Is.True);
            Assert.That(lua.EvaluateCondition("GameState.Story.Has('ready') and GameState.Story.Get('ready') == false and GameState.Story.Get('quest').details.accepted"), Is.True);
            lua.Execute("local q = GameState.Story.Get('quest'); q.stage = 4");
            Assert.That(lua.EvaluateCondition("GameState.Story.Get('quest').stage == 2"), Is.True);
            lua.Execute("local q = GameState.Story.Get('quest'); q.stage = 4; GameState.Story.Set('quest', q)");
            Assert.That(lua.EvaluateCondition("GameState.Story.Get('quest').stage == 4 and GameState.Story.Set == nil and GameState.Story.Remove == nil"), Is.True);
            Assert.That(() => lua.Execute("GameState.Story.Set('ready', 1)"), Throws.Exception);
            Assert.That(() => lua.Execute("GameState.Story.Get('missing')"), Throws.Exception);
            Assert.That(() => lua.Execute("GameState.Story.Set('bad', nil)"), Throws.Exception);
            Assert.That(() => lua.Execute("GameState.Story.Set('bad', { 1, 2 })"), Throws.Exception);
            Assert.That(() => lua.Execute("local q = {}; q.self = q; GameState.Story.Set('bad', q)"), Throws.Exception);
            Game.State.Story.Set("large", long.MaxValue);
            Assert.That(() => lua.Execute("GameState.Story.Get('large')"), Throws.Exception);
        }

        [Test]
        public void StringBindingsStillValidateLuaArguments()
        {
            var lua = Game.Lua.CreateEngine();

            Assert.That(() => lua.EvaluateCondition("GameState.Story.Has(42)"), Throws.Exception);
            Assert.That(() => lua.EvaluateCondition("GameState.Story.Has('a', 'b')"), Throws.Exception);
        }

        [Test]
        public void PlayerTagsUseTheLiveCharacterAndCacheParsedQueries()
        {
            var first = Game.CreatePlayer().Tags;
            first.SetSourceTags("boon", new[] { "State.Blessed.Mercury" });
            var lua = Game.Lua.CreateEngine();

            Assert.That(lua.EvaluateCondition("Player.Tags.Has('State.Blessed')"), Is.True);
            Assert.That(lua.EvaluateCondition("Player.Tags.HasExact('State.Blessed')"), Is.False);
            const string query = "Player.Tags.Matches('all(State.Blessed, none(State.Cursed))')";
            Assert.That(lua.EvaluateCondition(query), Is.True);

            var second = Game.CreatePlayer().Tags;
            second.SetSourceTags("condition", new[] { "State.Cursed" });
            Assert.That(lua.EvaluateCondition(query), Is.False, "Compiled Lua and tag queries must read the current character tags.");
            Assert.That(lua.EvaluateCondition("Player.Tags.Has('State.Cursed')"), Is.True);
            Assert.That(() => lua.EvaluateCondition("Player.Tags.Matches('all(State..Blessed)')"), Throws.Exception);
        }

        [Test]
        public void PlayerTagsFailClearlyWithoutACharacter()
        {
            var lua = Game.Lua.CreateEngine();
            Assert.That(() => lua.EvaluateCondition("Player.Tags.Has('State.Blessed')"), Throws.Exception);
        }

        [Test]
        public void UnsupportedSignaturesAreRejectedWhenBindingsAreRegistered()
        {
            Assert.That(() => Game.Bind(new UnsupportedParameterApi()), Throws.TypeOf<InvalidOperationException>());
            Assert.That(() => Game.Bind(new UnsupportedDtoApi()), Throws.TypeOf<InvalidOperationException>());
        }

        [Test]
        public void ExportedManifestMatchesTheValidatedLuaApi()
        {
            var expected = VulcanusLuaEngine.DescribeBindings();
            expected.clock = Core.Scripting.Editor.LuaBindingManifestExporter.DescribeClock(
                UnityEditor.AssetDatabase.LoadAssetAtPath<Core.SystemRoot>(Core.SystemRoot.PrefabPath).Clock);
            var path = Path.Combine(Path.GetDirectoryName(Application.dataPath) ?? string.Empty, "Generated/Scripting/bindings.json");

            Assert.That(File.Exists(path), Is.True);
            var actual = JsonUtility.FromJson<LuaBindingManifest>(File.ReadAllText(path));
            Assert.That(JsonUtility.ToJson(actual), Is.EqualTo(JsonUtility.ToJson(expected)));
        }

        [Test]
        public void PlayerSkillsAndTypedWorldStateAreAvailable()
        {
            var player = Game.State.Player;
            var world = Game.State.World;
            var lua = Game.Lua.CreateEngine();

            Assert.That(lua.EvaluateCondition("GameState.Player.Skills.GetLevel('base:hammer_mastery') == 0"), Is.True);
            lua.Execute("GameState.Player.Skills.TryLevelUp('base:hammer_mastery')");
            Assert.That(player.Skills.GetLevel("base:hammer_mastery"), Is.EqualTo(1));
            lua.Execute("GameState.World.SetFarmland('farm', 'farmland:1,2', true, false)");
            Assert.That(world.TryGet("farm", "farmland:1,2", out FarmlandState farmland), Is.True);
            Assert.That(farmland.plowed, Is.True);
            Assert.That(lua.EvaluateCondition("GameState.World.GetFarmland('farm', 'farmland:1,2').plowed"), Is.True);
            Assert.That(lua.EvaluateCondition("GameState.World.GetFarmland('farm', 'missing') == nil"), Is.True);
            lua.Execute("GameState.World.GetFarmland('farm', 'farmland:1,2').plowed = false");
            Assert.That(farmland.plowed, Is.True, "Lua receives a snapshot, not the persisted state object.");
        }

        [Test]
        public void HostFileAndOsLibrariesAreNotExposed()
        {
            var lua = Game.Lua.CreateEngine();

            Assert.That(lua.EvaluateCondition("os == nil and io == nil and dofile == nil"), Is.True);
            Assert.That(lua.EvaluateCondition("GameState.Story.Set == nil and GameState.Player.Skills.TryLevelUp == nil"), Is.True);
        }

        [LuaModule("Unsupported")]
        private sealed class UnsupportedParameterApi
        {
            [LuaCall] public bool Bad(DateTime value) => true;
        }

        [LuaTable]
        private sealed class UnsupportedDto
        {
            [LuaField] public DateTime timestamp;
        }

        [LuaModule("UnsupportedDto")]
        private sealed class UnsupportedDtoApi
        {
            [LuaCall] public UnsupportedDto Get() => new UnsupportedDto();
        }
    }
}
