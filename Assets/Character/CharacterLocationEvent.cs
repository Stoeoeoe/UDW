using Core.Events;

namespace Character
{
    /// <summary>A character entered the current location, or left it.</summary>
    public struct CharacterLocationEvent
    {
        public GameCharacter Character;
        public bool Entered;

        public static void Trigger(GameCharacter character, bool entered)
            => EventBus<CharacterLocationEvent>.Raise(new CharacterLocationEvent { Character = character, Entered = entered });
    }
}
