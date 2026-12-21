using System;
using System.Collections.Generic;
using System.Linq;
using Core.Common;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using UnityEngine;

namespace Core.Dialogue.Vulcanus
{
    /// <summary>A Vulcanus dialogue: its node graph, read straight from *.dialogue.json.</summary>
    [CreateAssetMenu(fileName = "VulcanusDialogue", menuName = "Game/Vulcanus/Dialogue")]
    [ImportedData]
    [Core.Catalogs.DefinitionResource(IdFormat = Core.Catalogs.DefinitionIdFormat.Any)]
    public sealed class VulcanusDialogueAsset : Core.Catalogs.DefinitionScriptableObject
    {
        internal const string NodesField = nameof(Nodes);
        [field: SerializeField, Validation.OneOf(NodesField, nameof(VulcanusDialogueNode.Id))] public string StartNodeId { get; private set; }
        [field: SerializeReference, Validation.Nested, Validation.Unique(nameof(VulcanusDialogueNode.Id)),
                JsonConverter(typeof(DialogueNodeArrayJsonConverter))]
        public VulcanusDialogueNode[] Nodes { get; private set; } = Array.Empty<VulcanusDialogueNode>();

        [NonSerialized] private Dictionary<string, int> _nodeIndexById;

        public bool TryGetNode(string nodeId, out VulcanusDialogueNode node)
        {
            node = nodeId != null && NodeIndexById.TryGetValue(nodeId, out var index) ? Nodes[index] : null;
            return node != null;
        }

        private Dictionary<string, int> NodeIndexById =>
            _nodeIndexById ??= Nodes.Select((node, index) => (node.Id, index)).ToDictionary(entry => entry.Id, entry => entry.index);
    }

    /// <summary>Reads a dialogue node array, skipping editor-only comment nodes and instantiating each node by "type".</summary>
    public sealed class DialogueNodeArrayJsonConverter : JsonConverter
    {
        private static readonly Dictionary<string, Type> Types = new()
        {
            ["line"] = typeof(VulcanusDialogueLineNode),
            ["choice"] = typeof(VulcanusDialogueChoiceNode),
            ["action"] = typeof(VulcanusDialogueActionNode),
            ["jump"] = typeof(VulcanusDialogueJumpNode)
        };

        public override bool CanConvert(Type objectType) => objectType == typeof(VulcanusDialogueNode[]);

        public override object ReadJson(JsonReader reader, Type objectType, object existingValue, JsonSerializer serializer)
        {
            var array = JArray.Load(reader);
            var nodes = new List<VulcanusDialogueNode>(array.Count);
            foreach (var token in array)
            {
                var json = (JObject)token;
                var type = (string)json["type"];
                if (type == "comment") continue;
                if (type == null || !Types.TryGetValue(type, out var nodeType))
                    throw new FormatException($"Unknown dialogue node type '{type}'.");
                var node = (VulcanusDialogueNode)Activator.CreateInstance(nodeType);
                serializer.Populate(json.CreateReader(), node);
                nodes.Add(node);
            }
            return nodes.ToArray();
        }

        public override void WriteJson(JsonWriter writer, object value, JsonSerializer serializer) =>
            throw new NotSupportedException("Definitions are only read.");
    }

    [Serializable, ImportedData]
    public abstract class VulcanusDialogueNode
    {
        [field: SerializeField] public string Id { get; private set; }
    }

    [Serializable, ImportedData]
    public sealed class VulcanusDialogueLineNode : VulcanusDialogueNode
    {
        [field: SerializeField, Tooltip("Leave empty for neutral text such as signs, boards or narration, without a portrait or nameplate.")]
        public string Speaker { get; private set; }
        [field: SerializeField] public string Emotion { get; private set; }
        [field: SerializeField] public string Text { get; private set; }
        [field: SerializeField] public string MsgKey { get; private set; }
        [field: SerializeField, Validation.OneOf(VulcanusDialogueAsset.NodesField, nameof(Id))] public string Next { get; private set; }
    }

    [Serializable, ImportedData]
    public sealed class VulcanusDialogueChoiceNode : VulcanusDialogueNode
    {
        [field: SerializeField, Validation.NotEmpty, Validation.Nested]
        public VulcanusDialogueChoiceOption[] Options { get; private set; } = Array.Empty<VulcanusDialogueChoiceOption>();
    }

    [Serializable, ImportedData]
    public sealed class VulcanusDialogueActionNode : VulcanusDialogueNode
    {
        [field: SerializeField, Validation.LuaChunk] public string Lua { get; private set; }
        [field: SerializeField, Validation.OneOf(VulcanusDialogueAsset.NodesField, nameof(Id))] public string Next { get; private set; }
    }

    [Serializable, ImportedData]
    public sealed class VulcanusDialogueJumpNode : VulcanusDialogueNode
    {
        [field: SerializeField, Tooltip("Empty jumps within this dialogue.")] public string TargetDialogueId { get; private set; }
        [field: SerializeField, Validation.NotEmpty,
                Validation.OneOf(VulcanusDialogueAsset.NodesField, nameof(Id), UnlessSet = nameof(TargetDialogueId))]
        public string TargetNodeId { get; private set; }
    }

    [Serializable, ImportedData]
    public sealed class VulcanusDialogueChoiceOption
    {
        [field: SerializeField] public string Id { get; private set; }
        [field: SerializeField] public string Text { get; private set; }
        [field: SerializeField] public string MsgKey { get; private set; }
        [field: SerializeField, Validation.LuaExpression] public string Condition { get; private set; }
        [field: SerializeField, Validation.NotEmpty, Validation.OneOf(VulcanusDialogueAsset.NodesField, nameof(VulcanusDialogueNode.Id))]
        public string TargetNodeId { get; private set; }
    }
}
